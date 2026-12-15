# Plan 83 · Add a machine

[← Plan index](../README.md)

Owner, 2026-12-13: "curious how man i manually add host?", "yes add it to backlog"; 2026-12-15: moved to alpha.18
(row 6); 2026-12-15, on the board: "yes i would add another macbook as host may be over tailnet or local network"
(a second Apple Silicon Mac is a host too; direct links over Tailscale or the LAN). Board first: this doc, the release row, the board [Hosts](../mock/Hosts.dc.html) frames A1 to A10 and the
design system. No service code until the owner approves the frames.

**Status:** Built (2026-12-15) on feat/hosts-add-machine: approved by the owner ("build it", all 12 open points at their defaults), reviewed twice, gated (release row 6).

**Verdict.** Settings › Studio › Hosts gets **Add a machine**: type a name, the app makes the machine's NATS login and storage
key, and shows one command to paste on the machine: an NVIDIA PC (Linux or Windows WSL2) or another Apple Silicon Mac. The command holds a **one-time join token**, never a key: the
machine trades it, once, within 1 h, for its credentials, then starts its runners as host processes (NVIDIA: `make
runners-nvidia`, no CUDA image; Mac: the Mac app's runners on Metal, no container). The dialog waits and turns to Connected when the host's first runner reports. Each
host row gets a menu: Rename, Copy command, Remove… (Remove revokes its NATS login and storage key at once). Ships as
the `hosts` tool's `add`, `rename`, `remove` (Assistant and helm mcp). About **26 h**.

## Corrections from the scout

1. **It is Settings › Studio › Hosts** (`?tab=hosts`, admins only; `web_service/components/admin/hosts.tsx`). The
   board's old page still draws it as a System tab; the new frames draw it as built.
2. **Host credentials are static today.** `.tools/make-secrets` writes each host's NATS users into
   `deploy/nats/nats.conf` (an account `HOST_<H>` per host, between the `gpu-hosts` markers) and its S3 identity into
   `s3_config.json`; a new host needs a NATS **restart** and a SeaweedFS restart (`make gpu-host-reload`). Nothing in
   the stack can mint either at runtime, and neither the dev stack nor the Mac app can run make-secrets from the UI.
3. **The host's name is its identity.** `<h>` is in its subjects, durables, registry and hosts keys and S3 identity
   (contracts/README.md, A remote GPU host). It cannot change after the host joins; the JarvisLabs VM showed as
   `gcp` because it reused gcp's credentials. Rename therefore sets a **label**; the id stays.
4. **The tunnel goes the other way.** `.tools/gpu-host-tunnel` runs on the stack's machine and needs SSH to the GPU
   machine; the GPU machine cannot reach the stack's HTTP. So the join must work over what the machine does reach:
   NATS (TLS) on its own `127.0.0.1:4222` through the tunnel, or a direct address.

## 1. How it works

```
Admin: Add a machine "lab"  ──►  studio: host row lab (pending), join token (hash kept, 1 h, single use)
                               ◄──  command (shows once)
GPU machine: paste command  ──►  NATS user join_lab, password = token  ──►  callout: token valid? → only hosts.join.lab
            request hosts.join.lab ──► studio: mark token used (atomic), mint NATS passwords + S3 key, reply over TLS
            write secrets 0600, make runners-nvidia GPU_HOST=lab ──► NATS user runner_lab_torch ──► callout: allowed
Studio sees hosts key lab.torch  ──►  dialog: Connected
```

**NATS: auth callout, no restart.** nats-server 2.15 (already pinned) supports an auth callout: studio_service
answers `$SYS.REQ.USER.AUTH` for every connection that is not a static user. Every static user (admin, studio,
runners on the Mac, gcp and fakeb of make-secrets) is listed in `auth_users` and keeps working exactly as now. For an
app-added host the callout looks up the host row, checks the password (argon2id hash in Postgres), and issues a user
JWT into one shared account `HOSTS` with **exactly today's per-host permissions** (contracts/README.md, A remote GPU
host; the same lists `make-secrets`' `user_block` writes, generated in Go) and today's per-host limits as user limits
(100 subscriptions, 1 MB payload). HELM's exports go to `HOSTS` once, by wildcard; each user's permissions narrow them
to its own host. The callout's signing key is a new secret `nats_callout_seed` (make-secrets, so the Mac app gets it
too); studio's callout user may only answer `$SYS.REQ.USER.AUTH`.

**Storage: SeaweedFS's IAM, no restart.** studio, with the admin S3 key it already has, calls SeaweedFS's embedded
IAM API (`CreateUser`, `CreateAccessKey`, `PutUserPolicy` with policy `runner`, `DeleteAccessKey`, `DeleteUser`) on
the same endpoint; identities made this way live in the filer and apply live. Step 1 of the build proves on
helmstudio-test that 4.53 merges them with the static `-s3.config` identities; if it does not, all identities move to
the filer (studio writes them at start from the same secrets) and `-s3.config` goes.

**The join token.** `hj_` + 32 random bytes (base64url) + the host id + the stack's CA fingerprint (sha256), all in
one string in the command. Postgres keeps only its sha256, `expires_at` (now + 1 h) and `used_at`. Redeeming is one
`UPDATE … SET used_at = now() WHERE hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING host`: a second
use, an expired token or a removed host gets `401`-like refusal from the callout and nothing is minted. A new token
(Copy command) replaces any unused one. Redeeming for a host that already joined **rotates** its credentials (a
reinstalled machine): the old NATS password and S3 key stop working. The machine pins the CA by the fingerprint on
its first TLS connect and saves `tls_ca` from the reply.

**The command.** The dialog's **Machine** chip picks NVIDIA (Linux · WSL2) or Mac; the token says which, so the
credentials cover exactly that machine's envs. One line each:

```
NVIDIA:  git clone -b v0.1.0-alpha.18 https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host hj_…
Mac:     xcode-select -p >/dev/null || xcode-select --install; git clone -b v0.1.0-alpha.18 https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host hj_…
```

`.tools/join-host` (new, POSIX sh; the redeem step is a small script run by `uv` in runner_service's env, which the
machine needs anyway and which already has the NATS client) checks what the machine needs and prints the fix for each
missing one (it never runs sudo), connects, redeems, writes `deploy/secrets/` (0600), asks for the models folder
(default `~/helmstudio-models`), then starts the runners. Models are then picked in the app (Models, Download for this
host), as now. With `--stack <addr>` it joins a direct address instead of the tunnel's `127.0.0.1`.

- **NVIDIA** (Linux, WSL2): needs `nvidia-smi`, `uv`, `ffmpeg`, `git`, `make` (the nvidia-linux guide's lines);
  starts `GPU_HOST=<h> make runners-nvidia`: env torch, and native when SGLang is found.
- **Mac** (Apple Silicon, macOS 15 or later): needs the Command Line Tools (clang, swiftc), `uv`, `ffmpeg`, `cmake`
  (Homebrew lines); starts `make runners HOST=<h>`: envs mlx, torch (MPS) and native, the same runners, extras, h3,
  zonos3 and pipersr builds the Mac app and `make runners` use today. The Makefile's runner targets take `HOST`
  (default `mac`, so nothing changes for the stack's own Mac) and read `nats_runner_<h>_<e>_url` and the host's S3
  key; the code env (Code shots) stays on the stack's Mac. Its memory budget is the runners' own report, as `mac`'s.
  A Mac can never be named `mac` (that is the stack's own).

**Tunnel or direct.** The dialog's **Link** chip:
- **Tunnel** (default for a cloud VM): also shows the line to run on the stack's machine,
  `.tools/gpu-host-tunnel start <user>@<addr> <port>`, with the two fields typed in the dialog.
- **Direct** (a Mac or PC on the tailnet or the LAN): the machine dials the stack's **link address**, put in the
  command as `--stack <addr>`. Off until an admin sets one (section 1b); the chip then shows it.

**Connected.** The dialog subscribes to the hosts list it already shows (SSE `hosts`); states: Waiting (token not
used), Joining (token used, no runner yet), Connected (a hosts key `<h>.*` live), Expired (1 h, unused: New command).

## 1b. Direct link: what the stack exposes, and how it stays safe

A link address is a Tailscale name or IP (`studio.tail1234.ts.net`, `100.101.5.7`) or a LAN one (`192.168.1.20`,
`studio.local`). Setting it (Hosts header, chip **Link**: A10) makes the stack listen there, and only there:

- **NATS through a TLS-only port.** NATS's own client port also takes plain clients (the stack's services are plain
  on the compose network), so it is never published beyond 127.0.0.1. Kong (already in the stack) gets one stream
  listener `<addr>:4443 ssl` that ends TLS and forwards to `nats:4222`; runners connect TLS first
  (`tls_handshake_first`) and verify the stack's CA. Kong's HTTP ports stay on 127.0.0.1.
- **S3 on its https port.** SeaweedFS's 8334 is TLS-only already; published on `<addr>:8334`, never 8333.
- **Bound to that address only**, never `0.0.0.0`; nothing else changes (web 8300, Postgres, NATS 4322 stay on
  127.0.0.1). On a LAN address anyone on that network can reach the two ports, so: only TLS, only per-host logins
  (the callout), join users limited to `hosts.join.<h>`, 256-bit single-use tokens (one login each), and the callout's
  argon2 work bounded (4 at a time; logins wait, none is refused for load). On a tailnet, the owner's Tailscale ACLs narrow it further.
- **The cert names the address.** The stack's server cert gets the address as a SAN. Today the CA's key is thrown
  away, so a new name means a new CA and every host's `tls_ca` goes stale; from now `make-secrets` keeps the CA key
  (`tls_ca_key`, 0600, never leaves `deploy/secrets/`) and re-issues only the server cert, so joined hosts keep
  working. An address that changes (a DHCP LAN IP) breaks direct hosts until it is set again: a tailnet name or a
  `.local` name is the better pick.
- **Who applies it.** The Mac app sets it from the chip (it writes the stack's env, re-issues the cert, restarts Kong
  and SeaweedFS, with a warning as for any restart). On a dev or compose stack the chip shows the line to run:
  `make up STACK_LINK=<addr>` (compose file `deploy/compose/link.yml`). Off removes both listeners.

## 2. Contracts (API 1.173.0)

- `POST /v1/studio/admin/hosts` `{name, label?, machine: nvidia|mac, link: tunnel|direct, ssh?}` → 201 `{host, command,
  stack_command?, expires_at}` (name: `^[a-z][a-z0-9]{1,15}$`, not `mac`, `fake`, nor an existing host: 409).
- `POST /v1/studio/admin/hosts/{host}/command` → 201 the same (a new token; the old unused one is void).
- `PATCH /v1/studio/admin/hosts/{host}` `{label}` → 200 (any host, static ones too: the label is studio's).
- `DELETE /v1/studio/admin/hosts/{host}` → 204: deletes its S3 user and keys, its row (the callout refuses it), kicks
  its live connections, unloads its keys (they go offline after 30 s anyway); a static host (make-secrets) → 409
  "Remove in make-secrets".
- `GET /v1/studio/hosts` gains `label`, `added` (`app` | `config`), `join` (`waiting` | `joining` | `expired` |
  null).
- `GET /v1/studio/hosts` also gains the stack's `link` (address or null); the Mac app sets it through its own
  stack settings, a compose stack through `STACK_LINK`.
- NATS: request `hosts.join.<h>` (callout-only user `join_<h>`), reply `{nats: {<env>: password, …}, s3: {key,
  secret}, tls_ca}` (envs torch and native for NVIDIA; mlx, torch and native for a Mac) (no other subject carries a secret; the reply goes to the caller's inbox over TLS).
- Tool catalog (built as a new admin tool `manage_hosts`, Build notes): `hosts` gains `action: add | rename | remove` (+ `name`, `label`, `machine`, `link`, `ssh`); `add` returns
  the command (one-time token, no key), remove asks for confirmation as other deletes do.

## 3. Rules

- **Admins only**, like the Hosts tab; hosts are the stack's, not an owner's (no row-level owner scoping; the row
  records `created_by`).
- No secret in a message, log, tool reply or API body except the join reply on the joining machine's own inbox.
  The command's token is single use, 1 h, hashed at rest.
- Remove is immediate: S3 key deleted; NATS connections of `runner_<h>_*` kicked (studio gets a system-account user
  limited to `$SYS.REQ.SERVER.PING.CONNZ` and `$SYS.REQ.SERVER.*.KICK`) and the callout refuses new ones. A run the
  host held is retried once on another host or fails, as for a lost host today.
- The callout down = no new host connections; static users and running hosts are not affected.

## 4. Left manual

- The tunnel's own line runs on the stack's machine (the app shows it; it does not run SSH).
- Joining the tailnet or LAN itself, and Tailscale ACLs; on a compose stack, `make up STACK_LINK=<addr>`.
- The NVIDIA driver, Homebrew and the Command Line Tools (join-host checks them and prints the lines; it never
  runs sudo).
- Hosts made by make-secrets (`gcp`, `fakeb`, the release stack's `gpu`) stay config hosts: Rename works, Remove says
  where to remove them.

## 5. Tests

studio Go: callout (static user passes through untouched; app host password ok; wrong password, removed host,
used token, expired token refused; permissions equal `user_block`'s for a sample host), token single use under two
concurrent redeems, rotate on re-join, remove deletes the S3 user and kicks. Contract tests (helmstudio-test):
add → redeem over NATS (a fake runner `runner-c` joins with the command's token and runs echo) → Connected → remove →
the runner's next request fails and its S3 put is denied; a second redeem of the same token refused; an expired token
(clock override) refused; a non-admin gets 403/404. A direct join through Kong's TLS stream (`tls_handshake_first`) with a cert for the link address; the
plain NATS port refused from the link address. Makefile: `make runners HOST=lab` reads lab's files (dry run). web:
dialog states, Machine and Link chips, menu, rename, remove confirm, the Link popup.

## 6. Phases

1. Prove on helmstudio-test: callout with the static users untouched; SeaweedFS IAM identities beside `-s3.config`.
2. Contracts, `make gen`, `make contracts-check`.
3. studio: migration (hosts, host_joins), callout, IAM client, routes, tool; make-secrets: callout seed, `HOSTS`
   account, `auth_users`.
4. join-host (NVIDIA and Mac), the Makefile's `HOST`, the link (Kong stream, compose `link.yml`, CA key,
   the Mac app's setting); nvidia-linux and mac-app guides and deploy/gpu-host README: the new first section.
5. web: button, dialog, row menu, rename, remove; design system; ContextMenus frame.
6. Review (security), fixes, gates, full `make test`.

## Open points (each with my default)

1. **Join token life:** 1 h, single use. Default 1 h.
2. **Link choices:** Tunnel and Direct both in the dialog. Default both, Tunnel selected.
3. **The command fetches the repo from GitHub** at the release tag (a clone; models come later from the app).
   Default yes; a Mac app stack offers the same command.
4. **A second Mac as a host:** in this row (owner, 2026-12-15). Its runners come from the clone, built as `make
   runners` builds them (needs the Command Line Tools and Homebrew's uv, ffmpeg, cmake). Default the clone; a
   "Join a stack" mode of the Mac app itself (no clone, nothing to install) goes to the backlog.
5. **Shared `HOSTS` account** for app-added hosts instead of an account per host: per-host connection caps become one
   cap for all app hosts (64); per-user subscription and payload limits stay. Default shared account.
6. **Static hosts** (`gcp`, `fakeb`, release `gpu`) stay as they are; no migration into the app. Default keep.
7. **Remove kicks at once** with a narrow system-account user for studio. Default yes (else up to the next reconnect).
8. **Label vs name:** the name is the id (fixed); Rename edits the label shown everywhere (Hosts, Models, run
   details). Default yes.
9. **Link address scope:** one address per stack (a tailnet name, or one LAN address); both at once later. Default
   one.
10. **Keep the CA key** in `deploy/secrets/` so a new link address re-issues only the server cert. Default yes (else
    every joined host must join again after a link change).
11. **Ports** of the direct link: 4443 (NATS over TLS, through Kong) and 8334 (S3 https). Default those.
12. **Code shots on a second Mac:** not offered (env code stays on the stack's Mac). Default no.

## Build notes

**Step 1, proofs (2026-12-15).** Both done on throwaway containers (`hostsproof`: nats:2.15.3-alpine3.22, the repo's
kong and seaweedfs 4.53 images, ports on 127.0.0.1, removed after), not on helmstudio-test. No fallback needed.

NATS auth callout in config mode: **works, no restart or reload.** 38 checks passed:
- Static users (HELM's admin, studio, a mac runner; HOST_FAKEB's `runner_fakeb_fake`) listed in `auth_users` connect
  as before and the callout is never asked; a static user with a wrong password is refused by the server itself.
- A user unknown to the config (`runner_lab_torch`) is approved live into `HOSTS`; wrong password, unknown user and
  no credentials are refused. Its per-user permissions hold (gcp's events, consumer and unload refused); its CMD pull
  consumer (filtered CREATE), fetch and ack, and a KV watch on `cancels` all work through HELM's wildcard exports;
  the 101st subscription is refused (user limit 100).
- `join_lab` with the token may only request `hosts.join.lab` (studio in HELM answers); a second use is refused.
- Kick: a SYS user allowed only `$SYS.REQ.SERVER.PING.CONNZ` and `$SYS.REQ.SERVER.*.KICK` finds the connection by
  `{"user": "runner_lab_torch"}` and kicks it by `cid`; after the host row is gone its reconnect is refused; any other
  `$SYS` request is refused.
- TLS first through Kong: nats-py (`tls_handshake_first`, the stack CA) connects through a Kong stream listener
  `4443 ssl` to plain `nats:4222`, publishes, and is refused with a wrong password; a plain client on that port and a
  client without the stack CA are refused.

Config shape (to generate in make-secrets):
```
system_account: SYS
accounts {
  HELM { ... users as now, plus
    {user: callout, password: $NATS_CALLOUT_PASSWORD, permissions: {publish: [], subscribe: ["$SYS.REQ.USER.AUTH"], allow_responses: true}}
    exports (once, accounts: [HOSTS]): services "$JS.API.INFO", "$JS.API.STREAM.INFO.>", "$JS.API.CONSUMER.CREATE.>",
      "$JS.API.CONSUMER.INFO.>", "$JS.API.CONSUMER.DELETE.>", "$JS.API.CONSUMER.MSG.NEXT.>" (response: stream),
      "$JS.API.DIRECT.GET.>", "$JS.FC.>", "$JS.ACK.>", "evt.run.>", "evt.model.>", "evt.media.>", "dlq.cmd.>",
      "$KV.registry.>", "$KV.hosts.>", "hosts.join.*"; streams "_INBOX_H.>",
      "$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.CMD.*"
    imports: {service: {account: HOSTS, subject: "runner.unload.>"}}   # local mac/fake unload subscribers still answer
  }
  HOSTS { limits: {max_connections: 64}  exports: [{service: "runner.unload.>", accounts: [HELM]}]
          imports: the same list from HELM }   # no users: all come from the callout
  SYS { users: [{user: hostkick, password: $NATS_HOSTKICK_PASSWORD, permissions: {publish: ["$SYS.REQ.SERVER.PING.CONNZ",
        "$SYS.REQ.SERVER.*.KICK"], subscribe: ["_INBOX_hostkick.>"]}}] }
}
authorization { auth_callout { issuer: <public key of nats_callout_seed (an account nkey, "A...")>, account: HELM,
  auth_users: [every static user: HELM's, each HOST_<H>'s runner_<h>_<e>, callout, hostkick] } }
```
Overlapping exports (`evt.run.>` to HOSTS and `evt.run.gcp.>` to HOST_GCP) are accepted.

Gotchas for the builders:
- **Every static user must be in `auth_users`**, or it goes to the callout and is refused. make-secrets writes the
  list from the same users it writes.
- **App hosts' inbox prefix is `_INBOX_H.<user>`** (not `_INBOX_<user>`): the KV watch's push deliveries land in
  HELM and reach HOSTS only through one stream import, which needs a token boundary (`_INBOX_H.>`). The runner takes
  it from a new `NATS_INBOX_PREFIX` (join-host writes it); the static hosts keep `_INBOX_<user>`. Subscribe permission
  `_INBOX_H.<user>.>`; the join user `_INBOX_<join_user>.>` (replies only, no import).
- Callout reply: `AuthorizationResponseClaims(subject = request UserNkey, aud = request Server.ID)` with the user JWT
  `UserClaims(subject = UserNkey, aud = "HOSTS", name = user)`, both signed by the callout account key; limits
  `Subs 100, Payload 1 MiB`; `Resp {MaxMsgs: 1, Expires: 1m}`. The join user's JWT gets `Expires` (2 min), a runner's 15 min (it logs in
  again through the callout; a removed host whose kick failed is out by then). No xkey
  (requests travel on the compose network only); a refusal is a response with `Error` set.
- Through Kong every direct-link client has Kong's address, so no per-source limit: the callout always checks a
  password, its argon2 work in a global semaphore of 4 (review fix 2026-12-15: a per-name throttle let anyone lock a
  host out by failing its logins).
- **One login per token** (review fix): the `join_<h>` login claims the token (`host_joins.claimed_at`, set
  atomically by the callout); a second login with it is refused, and the join redeems only a claimed token. A new
  command and Remove kick `join_<h>`, so no older session can read the reply in `_INBOX_join_<h>.>`. A wrong machine
  kind uses the token's login: copy a new command.
- Kong stream: route `protocols: [tls]`, matched by `destinations: [{port: 4443}]` (a client dialing an IP sends no
  SNI, so `snis` cannot match), the cert from `KONG_SSL_CERT`/`KONG_SSL_CERT_KEY`, `KONG_STREAM_LISTEN=<addr>:4443
  ssl`. NATS's `handshake_first: "1s"` makes link connects take ~1.07 s (Kong's upstream leg is plain). Python 3.14
  verifies strictly: the server cert needs the AKI, as make-secrets' recipe has.
- A kicked runner keeps reconnecting (refused each time) until it stops; join-host's runners should exit after a run
  of auth failures.

SeaweedFS 4.53 IAM: **works live beside `-s3.config`, no restart.** All checks passed:
- Needs two flags on `weed server`: **`-s3.iam.readOnly=false`** (default true: every IAM write is refused "IAM write
  operations are disabled") and **`-s3.iam.selfServiceRequiresGrant=true`** (default lets any key create more keys for
  itself: a host could keep a key past Remove).
- With the admin key: `CreateUser runner-<h>`, `CreateAccessKey`, `PutUserPolicy` (inline, the runner policy JSON).
  The key works at once (get under `u/`, put under `u/*/runs/*`; put elsewhere, delete, list and IAM calls denied);
  static identities (admin, runner-fakeb) keep working throughout. `AttachUserPolicy` with the static `runner` policy
  fails (NoSuchEntity: `-s3.config` policies are not visible to IAM), so the policy goes inline.
- Remove: `ListAccessKeys` + `DeleteAccessKey` each (denied at once, InvalidAccessKeyId), then `DeleteUser`
  (DeleteConflict while keys remain; the inline policy goes with the user). Rotate the same way: delete all keys, make one.
- IAM identities live in the filer and survive a restart.
- SeaweedFS warns its filer IAM gRPC is unauthenticated: anything on the compose network that reaches the filer's
  gRPC port can make users. True today too; the filer ports are never published. Backlog: `jwt.filer_signing.key`.

**Step 2, contracts (API 1.173.0).** Decisions:
- **`manage_hosts`, not `hosts` with actions.** contracts-check requires a tool with an admin route to be admin-only,
  and `hosts` is everyone's read. So `hosts` stays as it was and a new admin tool `manage_hosts` (assistant and mcp,
  card `delete`, destructive) takes `action` add | rename | remove with `name`, `label`, `machine`, `link`, `ssh`;
  output HostCommand | HostLabel | `{removed}`. Offered to admins only (fixtures/tools/offered.json).
- **Pending hosts are in `HostList.machines`** (admins only), not in `hosts`: a host waiting for its machine has no
  hosts key, so no `Host` entry. Each `Host` entry gains `label` and `added` (app | config); `HostList` gains
  `machines` and `link` (both admins only). `join` (waiting | joining | expired | null = joined) lives on the machine
  record.
- Routes: `POST /v1/studio/admin/hosts` (HostAdd → 201 HostCommand), `PATCH /v1/studio/admin/hosts/{host}`
  (HostLabelPut → HostLabel), `DELETE` (204; 409 for a config host), `POST …/{host}/command` (optional
  HostCommandPost: link, ssh → 201 HostCommand). New path parameter `HostId` (a pending host has no hosts key).
  `ssh` is `{target: "user@addr", port}`.
- Message `req.hosts.join` (`hosts.join.<host>`, queue group studio): request `{machine, hostname?}`; reply ok
  `{host, nats: {<env>: password}, s3: {key, secret}, tls_ca, inbox_prefix: "_INBOX_H"}` or `{error, code: refused |
  machine | internal}`. The token format is `hj_<rand>.<host>.<ca sha256 hex>`.
- contracts/README.md: new subsection "App-added hosts" under A remote GPU host. `make gen` regenerated studio,
  pipelines, runner, cli and web; web's `api.ts` with the main checkout's openapi-typescript 7.13.0 (same version as
  the lockfile; this worktree has no node_modules).

For the next builders:
- studio: the callout (Go, jwt/v2 + nkeys; nkeys is already indirect, jwt/v2 v2.8.3 is new), `hosts.join.*` answerer
  (queue group studio), the IAM client (SigV4 service `iam`, the S3 endpoint, form `Action=…&Version=2010-05-08`),
  the kick user, routes, `manage_hosts` in the assistant (createCards) and the hosts list's new fields. Studio's NATS
  user needs `hosts.join.*` subscribe.
- make-secrets/nats.conf: the config shape above; `auth_users` must hold every static user; SeaweedFS flags
  `-s3.iam.readOnly=false -s3.iam.selfServiceRequiresGrant=true` in deploy/docker-compose.yml (and the Mac app's).
- runner: `NATS_INBOX_PREFIX` (default `_INBOX_<user>`, app hosts `_INBOX_H.<user>`).
- cli (helm mcp): **cli/gen/catalog.json is not regenerated yet**: helm mcp panics at start on a catalog tool
  with no handler ("no handler for catalog tool manage_hosts"), so the cli builder runs `make -C cli gen` together
  with the `manage_hosts` handler (and adds it to mcp_test.go's destructive list).
- web: `HostList.machines` drives the Waiting / Joining / Expired cards; `label` replaces the name where shown.

**Step 5, web (2026-12-15).** Built in `web_service/components/admin/host-add.tsx` and `hosts.tsx`. Decisions:
- The dialog's states follow the Hosts screen's own 3 s poll (`HostList.machines` and the hosts keys); there is no
  hosts SSE. Connected = a live hosts key of the host; Expired also when the command's clock runs out client-side.
- A2 overlap fixed: the Link and Machine popups open under the foot, outside the dialog, never over a field (board A2
  redrawn the same way).
- Mac app vs compose: the signal is `window.helmDesktop` (lib/desktop.ts). The Link popup saves through a new
  `helmDesktop.setLink(address | null)`; **the desktop builder adds it to studio-preload** (writes the stack's env,
  re-issues the cert, restarts Kong and storage). Without it the popup shows `make up STACK_LINK=<addr>`; Turn off
  there clears the field (`make up STACK_LINK=`: empty = off, for the deploy builder to honour).
- Copy command mints a new command (`POST …/{host}/command` with the host's link and ssh), copies it and opens step 2.
- A machine still waiting has its own card; its menu greys Settings…, Unload all…, Evict all… "Offline" (board A6A
  and ContextMenus frame 38 match). Rename is the A7 dialog (blank label = none).
- Label shown in place of the id: Hosts cards and menus, Models (Host select, host chips), a take's Host row (Gallery
  panel, What went in), and the estimate and plan lines (Magic's block estimate, Send and Morph, the Timeline
  export's Runs on, Upscale's and Revoice's running line), through `useHostLabel` on the shared hosts poll (no extra
  reads).

**Steps 3-4, stack, studio, runner, join-host, tools (2026-12-15).** Decisions:
- **Secrets.** `nats_callout_seed` + `nats_callout_issuer` are made without Go (OpenSSL Ed25519, nkey encoded in awk;
  checked against Go nkeys), else by `nk` in nats-box (Docker); neither = an empty seed and app hosts stay off (503).
  macOS's LibreSSL has no Ed25519: the Mac app runs make-secrets with its VM's Docker. The callout's issuer, its and
  hostkick's passwords and the `authorization.auth_callout` block live in the included `nats_gpu_hosts.conf` (they
  differ per stack); `auth_users` is every `{user: …}` of nats.conf, so a static user added later is never left out.
  `tls_ca_key` is kept; `stack_tls_cert` is the full chain (an old one gets the CA appended); cert names are only added.
- **The CA pin.** join.py opens a TLS probe without verification, takes the chain's cert whose sha256 is the token's
  fingerprint, and only then connects verified with it and sends the token. Hence the chain in `stack_tls_cert`.
- **Redeem** is one UPDATE on the host's unused, unexpired token that also requires the token's machine kind (a wrong
  kind answers `machine` and keeps the token). Credentials are made after the token is marked used; any failure
  removes the IAM user and answers `internal`. SeaweedFS keys outside `[A-Za-z0-9]` are remade (join.py writes them
  into URLs and env files). argon2id m=19 MiB, t=2, p=1, at most 4 at once (no throttle).
- **Add** also refuses a name whose IAM user `runner-<name>` exists. Remove drops the host's keys from studio's view at
  once (studio's NATS user cannot write KV hosts; they age out in 30 s); a config host, `mac` or `fake` is 409.
- **Test stack.** `STUDIO_HOSTS_FAKE=on` (test-admin.yml) gives app hosts env `fake` too (req.hosts.join `nats.fake`),
  so contract_tests/tests/test_hosts_join.py runs echo on a fake runner joined as an app host.
- **Runner.** `NATS_INBOX_PREFIX` → `<prefix>.<user>`; exits 78 once auth refusals have lasted 10 minutes with no connect (a removed host stops;
  `.tools/runner` passes 78 on instead of restarting). App hosts never run make-secrets and get no plugins.
- **Link.** `make up STACK_LINK=<addr>` adds link.yml + tls.yml; empty = off. Kong's `nats-link` route is always in
  kong.yml (inert without a stream listener). The Mac app's stack runs in a VM that forwards to 127.0.0.1 only: there
  link.yml binds `STACK_LINK_BIND=127.0.0.1` and the app forwards `<addr>:4443` and `:8334` itself (desktop/src/forward.ts,
  bound to that address only; an address not on this Mac is refused). Applying a link uses the app's full restart.
  Release stack: `HELMSTUDIO_LINK` (default 127.0.0.1). Compose publishes on an IP only: the Makefile resolves a
  name to its one non-loopback IPv4 (`STACK_LINK_BIND`, unless set; else it stops with a reason); the release stack
  takes `HELMSTUDIO_LINK_BIND` beside a name. make-secrets refuses wildcards, IPv6 and odd text in both; studio
  checks `STUDIO_STACK_LINK` and `STUDIO_JOIN_REF` at start (invalid: app hosts off, logged). Remove retries its kick
  3 times and answers 204 even when it fails (logged).
- `manage_hosts.ssh.port` lost its `default: 22`: the MCP SDK filled in an `ssh` object without `target`.

Left open: tunnel joins on a dev stack need `STACK_TLS=on` (as GPU hosts did); IPv6 link addresses not supported;
SeaweedFS logs a harmless "no signing key for STS"; the Mac app forwarder was not run against a real VM; after a
studio restart within the hour a removed host may still list as offline until its hosts key ages out (the name is
free: `removed_hosts`). Backlog: the runner permissions on KV `cancels` and `host_settings` consumers
(`$JS.API.CONSUMER.CREATE.KV_cancels.>`, `…INFO/DELETE.KV_host_settings.>`) are wider than one host's own keys, in
make-secrets' `user_block` and so in the callout's copy (pre-existing; review 2026-12-15, not changed here).

**Review 2 fixes (2026-12-15).** Make-secrets writes `config_hosts` (studio `STUDIO_CONFIG_HOSTS_FILE`): those names
are never taken by Add (409) and Command/Remove refuse them; a join refused for its machine kind or hostname frees its
token's claim (the right machine can still use the command); a failed re-join keeps the old S3 key and NATS
passwords (Rotate makes the new key first, drops the old ones after the save); `removed_hosts` (migration 00100)
keeps a removed name free across a restart; `manage_hosts` checks the name before the path; the runner policy gains
`s3:ListBucketMultipartUploads` on the bucket (storage.py leftovers()).
