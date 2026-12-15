package studio

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/nats-io/jwt/v2"
	"github.com/nats-io/nats.go"
	"golang.org/x/crypto/argon2"

	"github.com/helmstudio/studio_service/common"
)

// The NATS auth callout of app-added hosts (plan 83; contracts/README.md "App-added hosts"): every login that is not a
// static user of nats.conf comes to $SYS.REQ.USER.AUTH. runner_<h>_<e> is approved by its password's argon2id hash,
// join_<h> by its host's unused, unexpired join token; both into the shared account HOSTS, with exactly the
// permissions make-secrets' user_block gives a host's user (the inbox under _INBOX_H). Anything else is refused.
// Passwords are never logged.

// hostEnvs are a machine kind's envs; fake (STUDIO_HOSTS_FAKE, the contract tests' echo pack) adds env fake.
func hostEnvs(machine string, fake bool) []string {
	envs := map[string][]string{"nvidia": {"torch", "native"}, "mac": {"mlx", "torch", "native"}}[machine]
	if fake {
		envs = append(slices.Clone(envs), "fake")
	}
	return envs
}

// runnerPermissions are user_block's permissions for runner_<h>_<e> (deploy: .tools/make-secrets), the inbox under
// _INBOX_H.<user> (the HOSTS account imports push deliveries by that prefix).
func runnerPermissions(h, e string) jwt.Permissions {
	k, d, u := h+"."+e, h+"-"+e, "runner_"+h+"_"+e
	var p jwt.Permissions
	p.Pub.Allow.Add(
		"evt.run."+h+".>", "dlq.cmd.run."+k, "dlq.cmd.model."+k, "dlq.cmd.media."+k,
		"evt.model."+h+".>", "evt.media."+h+".>", "$KV.registry."+k+".>", "$KV.hosts."+k,
		"$JS.API.INFO", "$JS.API.STREAM.INFO.CMD",
		"$JS.API.CONSUMER.CREATE.CMD.runner-"+d+".cmd.run."+k, "$JS.API.CONSUMER.INFO.CMD.runner-"+d,
		"$JS.API.CONSUMER.MSG.NEXT.CMD.runner-"+d, "$JS.ACK.CMD.runner-"+d+".>",
		"$JS.API.CONSUMER.CREATE.CMD.models-"+d+".cmd.model."+k, "$JS.API.CONSUMER.INFO.CMD.models-"+d,
		"$JS.API.CONSUMER.MSG.NEXT.CMD.models-"+d, "$JS.ACK.CMD.models-"+d+".>",
		"$JS.API.CONSUMER.CREATE.CMD.media-"+d+".cmd.media."+k, "$JS.API.CONSUMER.INFO.CMD.media-"+d,
		"$JS.API.CONSUMER.MSG.NEXT.CMD.media-"+d, "$JS.ACK.CMD.media-"+d+".>",
		"$JS.API.STREAM.INFO.KV_host_settings", "$JS.API.DIRECT.GET.KV_host_settings.$KV.host_settings."+h,
		"$JS.API.CONSUMER.CREATE.KV_host_settings.*.$KV.host_settings."+h, "$JS.API.CONSUMER.INFO.KV_host_settings.>",
		"$JS.API.CONSUMER.DELETE.KV_host_settings.>", "$JS.FC.KV_host_settings.>",
		"$JS.API.STREAM.INFO.KV_registry", "$JS.API.STREAM.INFO.KV_hosts",
		"$JS.API.STREAM.INFO.KV_cancels", "$JS.API.DIRECT.GET.KV_cancels.>", "$JS.FC.KV_cancels.>",
		"$JS.API.CONSUMER.CREATE.KV_cancels", "$JS.API.CONSUMER.CREATE.KV_cancels.>",
		"$JS.API.CONSUMER.INFO.KV_cancels.>", "$JS.API.CONSUMER.DELETE.KV_cancels.>",
	)
	p.Sub.Allow.Add("_INBOX_H."+u+".>", "runner.unload."+k, "$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.CMD.runner-"+d)
	p.Resp = &jwt.ResponsePermission{MaxMsgs: 1, Expires: time.Minute} // allow_responses: true
	return p
}

// newSecret is 32 random bytes, base64url without padding (43 characters).
func newSecret() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b) // never fails (crypto/rand)
	return base64.RawURLEncoding.EncodeToString(b)
}

// tokenHash is the sha256 hex of a join token (all the database keeps).
func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// argon2id parameters: the passwords are 256-bit random, so the hash guards a database leak, not a guessable password;
// OWASP's minimum keeps a login cheap.
const argonTime, argonMemory, argonThreads = 2, 19 * 1024, 1

// hashPassword is the argon2id PHC string of password.
func hashPassword(password string) string {
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	sum := argon2.IDKey([]byte(password), salt, argonTime, argonMemory, argonThreads, 32)
	b64 := base64.RawStdEncoding.EncodeToString
	return fmt.Sprintf("$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s", argon2.Version, argonMemory, argonTime, argonThreads,
		b64(salt), b64(sum))
}

// checkPassword says whether password matches the PHC string.
func checkPassword(password, phc string) bool {
	parts := strings.Split(phc, "$") // "", argon2id, v=19, m=…,t=…,p=…, salt, hash
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false
	}
	var m, t uint32
	var p uint8
	if _, err := fmt.Sscanf(parts[3], "m=%d,t=%d,p=%d", &m, &t, &p); err != nil {
		return false
	}
	salt, err1 := base64.RawStdEncoding.DecodeString(parts[4])
	want, err2 := base64.RawStdEncoding.DecodeString(parts[5])
	if err1 != nil || err2 != nil || len(want) == 0 {
		return false
	}
	got := argon2.IDKey([]byte(password), salt, t, m, p, uint32(len(want)))
	return subtle.ConstantTimeCompare(got, want) == 1
}

// throttle counts failed logins in the last minute: 10 per user name (direct-link clients all come through Kong's
// address, so not per source) and a global cap.
type throttle struct {
	mu     sync.Mutex
	failed map[string][]time.Time
	all    []time.Time
}

const throttlePerUser, throttleAll = 10, 300

// prune keeps the last minute of ts.
func prune(ts []time.Time, now time.Time) []time.Time {
	i := 0
	for i < len(ts) && now.Sub(ts[i]) >= time.Minute {
		i++
	}
	return ts[i:]
}

// blocked says whether user may not try now.
func (t *throttle) blocked(user string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.all = prune(t.all, now)
	return len(t.all) >= throttleAll || len(prune(t.failed[user], now)) >= throttlePerUser
}

// fail records a failed login of user.
func (t *throttle) fail(user string, now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.failed == nil || len(t.failed) > 10000 { // ponytail: a flood of names resets the per-user counts; the global cap stays
		t.failed = map[string][]time.Time{}
	}
	t.failed[user] = append(prune(t.failed[user], now), now)
	t.all = append(prune(t.all, now), now)
}

var errRefused = errors.New("not authorized")

// authorize answers one login: the user JWT's claims for an app host's user, else errRefused (or a database error).
func (s *Service) authorize(ctx context.Context, nkey, user, password string) (*jwt.UserClaims, error) {
	a := s.appHosts
	now := time.Now()
	if a.throttle.blocked(user, now) {
		return nil, errRefused
	}
	claims, err := s.lookupLogin(ctx, nkey, user, password)
	if errors.Is(err, errRefused) {
		a.throttle.fail(user, now)
	}
	return claims, err
}

// lookupLogin checks user and password against the hosts tables.
func (s *Service) lookupLogin(ctx context.Context, nkey, user, password string) (*jwt.UserClaims, error) {
	uc := jwt.NewUserClaims(nkey) // the subject is the connection's nkey
	uc.Audience, uc.Name = "HOSTS", user
	uc.Limits.Subs, uc.Limits.Payload = 100, 1<<20
	if rest, ok := strings.CutPrefix(user, "runner_"); ok {
		host, env, ok := strings.Cut(rest, "_")
		if !ok {
			return nil, errRefused
		}
		var machine, hash string
		err := common.System(ctx, s.db, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT h.machine, c.hash FROM hosts h JOIN host_creds c USING (host)
				WHERE h.host = $1 AND h.added = 'app' AND c.env = $2`, host, env).Scan(&machine, &hash)
		})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil, errRefused
		case err != nil:
			return nil, err
		case !slices.Contains(hostEnvs(machine, s.appHosts.Fake), env) || !checkPassword(password, hash):
			return nil, errRefused
		}
		uc.Permissions = runnerPermissions(host, env)
		return uc, nil
	}
	if host, ok := strings.CutPrefix(user, "join_"); ok {
		var found bool
		err := common.System(ctx, s.db, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM host_joins WHERE host = $1 AND token_hash = $2
				AND used_at IS NULL AND expires_at > clock_timestamp())`, host, tokenHash(password)).Scan(&found)
		})
		if err != nil || !found {
			return nil, cmpErr(err, errRefused)
		}
		uc.Permissions.Pub.Allow.Add("hosts.join." + host)
		uc.Permissions.Sub.Allow.Add("_INBOX_" + user + ".>")
		uc.Expires = time.Now().Add(2 * time.Minute).Unix()
		return uc, nil
	}
	return nil, errRefused
}

// ServeCallout answers $SYS.REQ.USER.AUTH on nc (the callout user's own connection) until it closes.
func (s *Service) ServeCallout(nc *nats.Conn) error {
	_, err := nc.Subscribe("$SYS.REQ.USER.AUTH", func(m *nats.Msg) {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if token := s.calloutReply(ctx, m.Data); token != "" {
			_ = m.Respond([]byte(token))
		}
	})
	return err
}

// calloutReply is the signed authorization response to one request ("" when the request cannot be read).
func (s *Service) calloutReply(ctx context.Context, request []byte) string {
	a := s.appHosts
	rc, err := jwt.DecodeAuthorizationRequestClaims(string(request))
	if err != nil {
		log.Printf("hosts callout: unreadable request: %v", err)
		return ""
	}
	r := jwt.NewAuthorizationResponseClaims(rc.UserNkey)
	r.Audience = rc.Server.ID
	uc, err := s.authorize(ctx, rc.UserNkey, rc.ConnectOptions.Username, rc.ConnectOptions.Password)
	switch {
	case errors.Is(err, errRefused):
		r.Error = "not authorized"
	case err != nil:
		log.Printf("hosts callout: %s: %v", rc.ConnectOptions.Username, err)
		r.Error = "not authorized"
	default:
		if r.Jwt, err = uc.Encode(a.Issuer); err != nil {
			r.Jwt, r.Error = "", "not authorized"
		}
	}
	token, err := r.Encode(a.Issuer)
	if err != nil {
		log.Printf("hosts callout: signing: %v", err)
		return ""
	}
	return token
}
