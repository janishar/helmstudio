package studio

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"log"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nkeys"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// App-added hosts (API 1.173, plan 83; contracts/README.md "App-added hosts"): Settings › Hosts › Add a machine makes
// a host row and a one-time join token (only its sha256 is kept); the machine trades the token, once, over NATS
// (hosts.join.<host>) for its NATS passwords (argon2id hashes kept) and its S3 key (SeaweedFS IAM). Remove deletes
// its S3 identity and rows and kicks its connections. Admins only; the rows are the deployment's (System).

// AppHosts is what app-added hosts need; without it (a secret missing) Add and Copy command answer 503.
type AppHosts struct {
	Issuer nkeys.KeyPair // the callout account's key (nats_callout_seed): signs the callout's answers
	CA     string        // the stack's CA, PEM (tls_ca): in the join reply; its sha256 is in every token
	Link   string        // the stack's link address (STUDIO_STACK_LINK); "" = Direct is off
	Ref    string        // the git ref the command clones (STUDIO_JOIN_REF)
	Fake   bool          // STUDIO_HOSTS_FAKE: every app host also gets env fake (the contract tests)
	IAM    *IAM
	Kick   func(ctx context.Context, users []string) error // closes users' live connections (NatsKick)
	// ConfigHosts is the file of make-secrets' host names, one a line (STUDIO_CONFIG_HOSTS_FILE: config_hosts): their
	// NATS users are static, so their names are never an app host's. Read at every use; "" or unreadable = none.
	ConfigHosts string

	fingerprint string
}

// SetAppHosts turns app-added hosts on; the CA must be a PEM certificate.
func (s *Service) SetAppHosts(a *AppHosts) error {
	a.CA = strings.TrimSpace(a.CA) + "\n" // *_FILE values come trimmed
	block, _ := pem.Decode([]byte(a.CA))
	if block == nil || block.Type != "CERTIFICATE" {
		return errors.New("tls_ca is not a PEM certificate")
	}
	sum := sha256.Sum256(block.Bytes)
	a.fingerprint = hex.EncodeToString(sum[:])
	s.appHosts = a
	return nil
}

// ValidLink is STUDIO_STACK_LINK as kept (trimmed, lower-cased), ok false when it is not a link address: a LAN or
// tailnet IPv4 (not 0.x, multicast or broadcast) or a host name; never a wildcard, IPv6 or odd text (it goes into the
// join command). As make-secrets and the Mac app's rules.validLink.
func ValidLink(v string) (string, bool) {
	a := strings.ToLower(strings.TrimSpace(v))
	if m := ipv4Pattern.FindStringSubmatch(a); m != nil {
		for i, o := range m[1:] {
			n, _ := strconv.Atoi(o)
			if n > 255 || (i == 0 && (n == 0 || n >= 224)) {
				return "", false
			}
		}
		return a, true
	}
	if len(a) > 253 || !namePattern.MatchString(a) {
		return "", false
	}
	last := a[strings.LastIndex(a, ".")+1:]
	return a, strings.ContainsAny(last, "abcdefghijklmnopqrstuvwxyz") // digits only is a bad IP
}

var (
	ipv4Pattern    = regexp.MustCompile(`^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$`)
	namePattern    = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$`)
	joinRefPattern = regexp.MustCompile(`^[A-Za-z0-9._/][A-Za-z0-9._/-]{0,63}$`)
)

// ValidJoinRef says whether STUDIO_JOIN_REF can go into the join command (git clone -b <ref>): 1-64 of
// A-Za-z0-9._/-, not starting with -.
func ValidJoinRef(v string) bool { return joinRefPattern.MatchString(v) }

const joinTTL = time.Hour

var errAppHostsOff = network.NewServiceUnavailableError("Add a machine needs make secrets", nil)

// appRow is a hosts row.
type appRow struct {
	Host      string
	Label     *string
	Added     string
	Machine   *string
	Link      *string
	SSH       *dto.HostSSH
	JoinedAt  *time.Time
	CreatedAt time.Time
	ExpiresAt *time.Time // its join token's
	UsedAt    *time.Time
}

const appRowCols = `h.host, h.label, h.added, h.machine, h.link, h.ssh, h.joined_at, h.created_at, j.expires_at, j.used_at`
const appRowFrom = ` FROM hosts h LEFT JOIN host_joins j USING (host)`

// machineDTO is an app row as HostMachine; reported says whether a runner of the host reported since it joined.
func (r appRow) machineDTO(reported bool, now time.Time) dto.HostMachine {
	out := dto.HostMachine{Host: r.Host, Label: r.Label, Machine: deref(r.Machine), Link: deref(r.Link), SSH: r.SSH,
		JoinedAt: r.JoinedAt, CreatedAt: r.CreatedAt}
	state := ""
	switch {
	case r.ExpiresAt != nil && r.UsedAt == nil && now.Before(*r.ExpiresAt):
		state, out.ExpiresAt = "waiting", r.ExpiresAt
	case r.ExpiresAt != nil && r.UsedAt == nil:
		state = "expired"
	case !reported:
		state = "joining"
	}
	if state != "" {
		out.Join = &state
	}
	return out
}

// reported says whether a hosts key of host was written at or after since (nil: never joined, false).
func (s *Service) reported(host string, since *time.Time) bool {
	return since != nil && slices.ContainsFunc(s.registry.Hosts(), func(v registry.Host) bool {
		return v.Host == host && !v.UpdatedAt.Before(*since)
	})
}

// configHost says whether host is the stack's own (mac, fake) or a make-secrets host (config_hosts).
func (s *Service) configHost(host string) bool {
	if host == "mac" || host == "fake" {
		return true
	}
	if s.appHosts == nil || s.appHosts.ConfigHosts == "" {
		return false
	}
	raw, err := os.ReadFile(s.appHosts.ConfigHosts)
	if err != nil {
		log.Printf("hosts: config hosts: %v", err)
		return false
	}
	return slices.Contains(strings.Fields(string(raw)), host)
}

// hostKnown says whether host has a hosts key (fresh or not) written after its last Remove (removed_hosts: a removed
// app host's keys stay in the KV up to its 1 h age, and come back into the registry when studio restarts). tx is System.
func (s *Service) hostKnown(ctx context.Context, tx pgx.Tx, host string) (bool, error) {
	var removed *time.Time
	err := tx.QueryRow(ctx, `SELECT removed_at FROM removed_hosts WHERE host = $1`, host).Scan(&removed)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	return slices.ContainsFunc(s.registry.Hosts(), func(v registry.Host) bool {
		return v.Host == host && (removed == nil || v.UpdatedAt.After(*removed))
	}), nil
}

// joinCommand is the line to paste on the machine, and the tunnel's line for the stack's machine.
func (s *Service) joinCommand(machine, link string, ssh *dto.HostSSH, token string) (string, *string) {
	a := s.appHosts
	line := fmt.Sprintf("git clone -b %s https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host %s", a.Ref, token)
	if machine == "mac" {
		line = "xcode-select -p >/dev/null || xcode-select --install; " + line
	}
	if link == "direct" {
		return line + " --stack " + a.Link, nil
	}
	stack := fmt.Sprintf(".tools/gpu-host-tunnel start %s %d", ssh.Target, ssh.Port)
	return line, &stack
}

// newToken is a join token: hj_<32 random bytes>.<host>.<the CA's sha256>.
func (s *Service) newToken(host string) string {
	return "hj_" + newSecret() + "." + host + "." + s.appHosts.fingerprint
}

// issue writes host's new join token (voiding any unused one) and answers the command. tx is System, host's row locked;
// after the commit the caller kicks join_<host> (kickJoin), so a session of an older token cannot read the new reply.
func (s *Service) issue(ctx context.Context, tx pgx.Tx, row appRow) (dto.HostCommand, error) {
	token := s.newToken(row.Host)
	var expires time.Time
	if err := tx.QueryRow(ctx, `INSERT INTO host_joins (host, token_hash, machine, expires_at)
		VALUES ($1, $2, $3, clock_timestamp() + $4 * interval '1 second') ON CONFLICT (host) DO UPDATE SET
		token_hash = excluded.token_hash, machine = excluded.machine, expires_at = excluded.expires_at, used_at = NULL,
		claimed_at = NULL RETURNING expires_at`, row.Host, tokenHash(token), *row.Machine, joinTTL.Seconds()).Scan(&expires); err != nil {
		return dto.HostCommand{}, err
	}
	row.ExpiresAt, row.UsedAt = &expires, nil
	line, stack := s.joinCommand(*row.Machine, *row.Link, row.SSH, token)
	return dto.HostCommand{Host: row.machineDTO(false, time.Now()), Command: line, StackCommand: stack,
		ExpiresAt: expires}, nil
}

// linkReady refuses Direct while the stack has no link address.
func (s *Service) linkReady(link string) error {
	if link == "direct" && s.appHosts.Link == "" {
		return network.NewUnprocessableError("no link address is set", nil)
	}
	return nil
}

// AddHost answers POST /admin/hosts: the host row (waiting) and its first command.
func (s *Service) AddHost(ctx context.Context, caller common.Caller, body *dto.HostAdd) (dto.HostCommand, error) {
	if !caller.IsAdmin() {
		return dto.HostCommand{}, errAdmin
	}
	if s.appHosts == nil {
		return dto.HostCommand{}, errAppHostsOff
	}
	if err := s.linkReady(body.Link); err != nil {
		return dto.HostCommand{}, err
	}
	taken := network.NewConflictError(body.Name+" is taken", nil)
	if s.configHost(body.Name) {
		return dto.HostCommand{}, taken
	}
	// a make-secrets host's static storage identity (when IAM lists it) is never taken over
	if exists, err := s.appHosts.IAM.Exists(ctx, body.Name); err != nil {
		log.Printf("hosts: %v", err)
		return dto.HostCommand{}, network.NewServiceUnavailableError("storage is unreachable; try again", nil)
	} else if exists {
		return dto.HostCommand{}, taken
	}
	var out dto.HostCommand
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		if known, err := s.hostKnown(ctx, tx, body.Name); err != nil {
			return err
		} else if known {
			return taken
		}
		row, err := one[appRow](ctx, tx, `WITH h AS (INSERT INTO hosts (host, label, added, machine, link, ssh, created_by)
			VALUES ($1, $2, 'app', $3, $4, $5, $6) ON CONFLICT (host) DO NOTHING RETURNING *)
			SELECT h.host, h.label, h.added, h.machine, h.link, h.ssh, h.joined_at, h.created_at, NULL::timestamptz,
			NULL::timestamptz FROM h`, body.Name, dto.LabelOf(body.Label), body.Machine, body.Link, sshOf(body.Link, body.SSH), caller.ID)
		if errors.Is(err, errNotFound) {
			return taken
		} else if err != nil {
			return err
		}
		out, err = s.issue(ctx, tx, row)
		return err
	})
	if err == nil {
		log.Printf("hosts: %s added %s (%s, %s)", caller.ID, body.Name, body.Machine, body.Link)
		s.kickJoin(body.Name) // a removed same-named host's session, should its kick have failed
	}
	return out, err
}

// sshOf keeps ssh only for a tunnel.
func sshOf(link string, ssh *dto.HostSSH) *dto.HostSSH {
	if link != "tunnel" {
		return nil
	}
	return ssh
}

// appHost locks host's app row; another known host is 409 (make-secrets', the stack's own), else 404.
func (s *Service) appHost(ctx context.Context, tx pgx.Tx, host string) (appRow, error) {
	row, err := one[appRow](ctx, tx, `SELECT `+appRowCols+appRowFrom+` WHERE h.host = $1 FOR UPDATE OF h`, host)
	if err == nil && row.Added == "app" {
		return row, nil
	}
	if !errors.Is(err, errNotFound) && err != nil {
		return row, err
	}
	known, kerr := s.hostKnown(ctx, tx, host)
	if kerr != nil {
		return row, kerr
	}
	if err == nil || known || s.configHost(host) {
		return row, network.NewConflictError("Remove in make-secrets", nil)
	}
	return row, err
}

// HostCommand answers POST /admin/hosts/{host}/command: a new token (the unused one void), link and ssh as given.
func (s *Service) HostCommand(ctx context.Context, caller common.Caller, host string, body *dto.HostCommandPost) (dto.HostCommand, error) {
	if !caller.IsAdmin() {
		return dto.HostCommand{}, errAdmin
	}
	if s.appHosts == nil {
		return dto.HostCommand{}, errAppHostsOff
	}
	var out dto.HostCommand
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		row, err := s.appHost(ctx, tx, host)
		if err != nil {
			return err
		}
		if body.Link != nil {
			row.Link = body.Link
		}
		if body.SSH != nil {
			row.SSH = body.SSH
		}
		if why := dto.LinkValid(*row.Link, row.SSH); why != "" {
			return network.NewUnprocessableError(why, nil)
		}
		if err := s.linkReady(*row.Link); err != nil {
			return err
		}
		row.SSH = sshOf(*row.Link, row.SSH)
		if _, err := tx.Exec(ctx, `UPDATE hosts SET link = $2, ssh = $3 WHERE host = $1`, host, *row.Link, row.SSH); err != nil {
			return err
		}
		out, err = s.issue(ctx, tx, row)
		return err
	})
	if err == nil {
		s.kickJoin(host)
	}
	return out, err
}

// LabelHost answers PATCH /admin/hosts/{host}: any host with a key or a row; the label is studio's.
func (s *Service) LabelHost(ctx context.Context, caller common.Caller, host string, body *dto.HostLabelPut) (dto.HostLabel, error) {
	if !caller.IsAdmin() {
		return dto.HostLabel{}, errAdmin
	}
	label := dto.LabelOf(body.Label)
	out := dto.HostLabel{Host: host, Label: label}
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE hosts SET label = $2 WHERE host = $1`, host, label)
		if err != nil || tag.RowsAffected() == 1 {
			return err
		}
		if known, err := s.hostKnown(ctx, tx, host); err != nil || !(known || s.configHost(host)) {
			return cmpErr(err, errNotFound)
		}
		_, err = tx.Exec(ctx, `INSERT INTO hosts (host, label, added) VALUES ($1, $2, 'config')
			ON CONFLICT (host) DO UPDATE SET label = excluded.label`, host, label)
		return err
	})
	return out, err
}

// RemoveHost answers DELETE /admin/hosts/{host}: its S3 identity first (a failure keeps everything), then its rows
// and settings, then its live connections kicked (its keys go offline after 30 s). A failed kick still answers 204
// (logged): its logins are gone, so its runners are out at their JWT's end (15 min) or their next reconnect.
func (s *Service) RemoveHost(ctx context.Context, caller common.Caller, host string) error {
	if !caller.IsAdmin() {
		return errAdmin
	}
	var machine string
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		row, err := s.appHost(ctx, tx, host)
		if err != nil {
			return err
		}
		if s.appHosts == nil {
			return errAppHostsOff
		}
		machine = *row.Machine
		if err := s.appHosts.IAM.Remove(ctx, host); err != nil {
			log.Printf("hosts: remove %s: %v", host, err)
			return network.NewServiceUnavailableError("storage is unreachable; try again", nil)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM hosts WHERE host = $1`, host); err != nil {
			return err
		}
		// its keys still in the KV (up to their 1 h age) no longer make the name known; markers past 2 h go
		if _, err := tx.Exec(ctx, `DELETE FROM removed_hosts WHERE removed_at < clock_timestamp() - interval '2 hours'`); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO removed_hosts (host) VALUES ($1)
			ON CONFLICT (host) DO UPDATE SET removed_at = excluded.removed_at`, host); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM host_settings WHERE host = $1`, host)
		return err
	})
	if err != nil {
		return err
	}
	log.Printf("hosts: %s removed %s", caller.ID, host)
	s.kick(host, machine, true)
	// its keys leave studio's view now (studio may not write KV hosts); after a restart within their 1 h age they show
	// offline in the list, but removed_hosts keeps the name free (hostKnown)
	for _, v := range s.registry.Hosts() {
		if v.Host == host {
			_ = s.registry.SetHost(v.Host+"."+v.Env, nil)
		}
	}
	return nil
}

// kick closes host's runner connections, and its join user's with join (the callout refuses their reconnects).
func (s *Service) kick(host, machine string, join bool) {
	var users []string
	if join {
		users = append(users, "join_"+host)
	}
	for _, e := range hostEnvs(machine, s.appHosts.Fake) {
		users = append(users, "runner_"+host+"_"+e)
	}
	s.kickUsers(host, users)
}

// kickJoin closes join_<host>'s connections: a new command voids the sessions of the older one.
func (s *Service) kickJoin(host string) { s.kickUsers(host, []string{"join_" + host}) }

// kickUsers kicks users, 3 tries; a failure is only logged (the answer stands): the callout refuses their reconnects,
// a runner's JWT ends within 15 minutes (runnerJWTLife) and a join session's within 2.
func (s *Service) kickUsers(host string, users []string) {
	var err error
	for try := range 3 {
		if try > 0 {
			time.Sleep(time.Duration(try) * 200 * time.Millisecond)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = s.appHosts.Kick(ctx, users)
		cancel()
		if err == nil {
			return
		}
	}
	log.Printf("hosts: kick %s: %v", host, err)
}

// hostRows are every hosts row (labels of all hosts, the app hosts' machines). tx is System.
func hostRows(ctx context.Context, tx pgx.Tx) ([]appRow, error) {
	return collect[appRow](ctx, tx, `SELECT `+appRowCols+appRowFrom+` ORDER BY h.created_at, h.host`)
}

// ------------------------------------------------------------------ the join

// joinRequest is req.hosts.join's request.
type joinRequest struct {
	Machine  string `json:"machine"`
	Hostname string `json:"hostname"`
}

// joinError is req.hosts.join's error reply.
type joinError struct {
	Error string `json:"error"`
	Code  string `json:"code"`

	claimed *time.Time // refused before the redeem: after the reply the session is kicked and this claim freed
}

// joinOK is req.hosts.join's reply: secrets, sent to the caller's inbox only, never logged.
type joinOK struct {
	Host        string            `json:"host"`
	NATS        map[string]string `json:"nats"`
	S3          map[string]string `json:"s3"`
	TLSCA       string            `json:"tls_ca"`
	InboxPrefix string            `json:"inbox_prefix"`
}

// releaseJoin frees host's token's claim made at claimed after a refusal before the redeem (a wrong machine kind or
// request): the right machine can log in with the same command (a newer token's claim is left alone).
func (s *Service) releaseJoin(host string, claimed time.Time) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `UPDATE host_joins SET claimed_at = NULL WHERE host = $1 AND claimed_at = $2
			AND used_at IS NULL`, host, claimed)
		return err
	})
	if err != nil {
		log.Printf("hosts: join %s: release: %v", host, err)
	}
}

// ServeJoins answers hosts.join.* on nc (studio's own connection, queue group studio).
func (s *Service) ServeJoins(nc *nats.Conn) error {
	_, err := nc.QueueSubscribe("hosts.join.*", "studio", func(m *nats.Msg) {
		ctx, cancel := context.WithTimeout(context.Background(), 9*time.Second)
		defer cancel()
		host := strings.TrimPrefix(m.Subject, "hosts.join.")
		reply := s.Join(ctx, host, m.Data)
		raw, _ := json.Marshal(reply)
		_ = m.Respond(raw)
		if e, ok := reply.(joinError); ok && e.claimed != nil {
			_ = nc.Flush()   // the reply first
			s.kickJoin(host) // then the session, so only a new login can claim the token again
			s.releaseJoin(host, *e.claimed)
		}
	})
	return err
}

// hostnamePattern is req.hosts.join's hostname.
func hostnameOK(h string) bool {
	return len(h) <= 64 && strings.Trim(h, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-") == ""
}

// Join redeems host's token once (claimed by the one join_<host> login the callout let in: the only session that can
// send hosts.join.<host>) (atomically, before anything is made) and mints the host's credentials: a NATS
// password per env of its machine and its S3 key (an existing host's are rotated, its connections kicked). A failure
// after the redeem leaves no new credential (the machine asks for a new command).
func (s *Service) Join(ctx context.Context, host string, data []byte) any {
	// the claim of host's live, unused token (nil: none), freed on a refusal before the redeem
	claim := func() *time.Time {
		var at *time.Time
		_ = common.System(ctx, s.db, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT claimed_at FROM host_joins WHERE host = $1 AND used_at IS NULL
				AND expires_at > clock_timestamp()`, host).Scan(&at)
		})
		return at
	}
	var req joinRequest
	if err := json.Unmarshal(data, &req); err != nil || !hostnameOK(req.Hostname) {
		return joinError{"the request is not req.hosts.join's", "refused", claim()}
	}
	var rejoin bool // the host joined before: a rotate
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `UPDATE host_joins j SET used_at = clock_timestamp() FROM hosts h WHERE j.host = $1
			AND h.host = j.host AND j.machine = $2 AND j.claimed_at IS NOT NULL AND j.used_at IS NULL
			AND j.expires_at > clock_timestamp() RETURNING h.joined_at IS NOT NULL`, host, req.Machine).Scan(&rejoin)
	})
	redeemed := err == nil
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	if err != nil {
		log.Printf("hosts: join %s: %v", host, err)
		return joinError{"try again", "internal", nil}
	}
	if !redeemed {
		if at := claim(); at != nil {
			return joinError{"this command is for another machine kind", "machine", at}
		}
		return joinError{"this command was used, expired or its host removed", "refused", nil}
	}
	failed := joinError{"the stack could not make this machine's keys; copy a new command", "internal", nil}
	envs := hostEnvs(req.Machine, s.appHosts.Fake)
	passwords, hashes := map[string]string{}, map[string]string{}
	for _, e := range envs {
		passwords[e] = newSecret()
		h, err := hashPassword(ctx, passwords[e])
		if err != nil {
			log.Printf("hosts: join %s: %v", host, err)
			return failed
		}
		hashes[e] = h
	}
	// a re-join's failure keeps the host working: its old key and NATS logins stay; a first join's leaves no identity
	undo := func(key string) {
		var err error
		if rejoin && key != "" {
			err = s.appHosts.IAM.DropKeys(ctx, host, []string{key})
		} else if !rejoin {
			err = s.appHosts.IAM.Remove(ctx, host)
		}
		if err != nil {
			log.Printf("hosts: join %s: undo: %v", host, err)
		}
	}
	key, secret, old, err := s.appHosts.IAM.Rotate(ctx, host)
	if err != nil {
		log.Printf("hosts: join %s: %v", host, err)
		undo("")
		return failed
	}
	err = common.System(ctx, s.db, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `UPDATE hosts SET joined_at = clock_timestamp(), hostname = NULLIF($2, '')
			WHERE host = $1 AND added = 'app' RETURNING 1`, host, req.Hostname).Scan(new(int)); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM host_creds WHERE host = $1`, host); err != nil {
			return err
		}
		for e, h := range hashes {
			if _, err := tx.Exec(ctx, `INSERT INTO host_creds (host, env, hash) VALUES ($1, $2, $3)`, host, e, h); err != nil {
				return err
			}
		}
		return nil
	})
	if errors.Is(err, pgx.ErrNoRows) { // removed meanwhile: its identity goes (Rotate may have made it again)
		if err := s.appHosts.IAM.Remove(ctx, host); err != nil {
			log.Printf("hosts: join %s: removed meanwhile: %v", host, err)
		}
		return joinError{"this host was removed", "refused", nil}
	}
	if err != nil {
		log.Printf("hosts: join %s: %v", host, err)
		undo(key)
		return failed
	}
	if err := s.appHosts.IAM.DropKeys(ctx, host, old); err != nil {
		log.Printf("hosts: join %s: old keys: %v", host, err) // ponytail: they work until the next join or Remove
	}
	s.kick(host, req.Machine, false) // a rotate: the old logins' connections (their reconnects are refused)
	log.Printf("hosts: %s joined (%s)", host, req.Machine)
	return joinOK{Host: host, NATS: passwords, S3: map[string]string{"key": key, "secret": secret}, TLSCA: s.appHosts.CA,
		InboxPrefix: "_INBOX_H"}
}
