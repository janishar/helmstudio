# Plan 83 · Add a machine

[← Plan index](../README.md)

Owner, 2026-12-13: "curious how man i manually add host?", "yes add it to backlog"; 2026-12-15: moved to alpha.18
(row 6). Board first: this doc, the release row, the board [Hosts](../mock/Hosts.dc.html) frames A1 to A9 and the
design system. No service code until the owner approves the frames.

**Status:** Board drawn, awaiting approval.

**Verdict.** Settings › Studio › Hosts gets **Add a machine**: type a name, the app makes the machine's NATS login and storage
key, and shows one command to paste on the GPU machine. The command holds a **one-time join token**, never a key: the
machine trades it, once, within 1 h, for its credentials, then starts its runners as host processes (`make
runners-nvidia`, no CUDA image). The dialog waits and turns to Connected when the host's first runner reports. Each
host row gets a menu: Rename, Copy command, Remove… (Remove revokes its NATS login and storage key at once). Ships as
the `hosts` tool's `add`, `rename`, `remove` (Assistant and helm mcp). About **20 h**.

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

**The command.** One line, Linux or Windows WSL2 (Ubuntu), same text:

```
git clone -b v0.1.0-alpha.18 https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host hj_…
```

`.tools/join-host` (new, POSIX sh; the redeem step is a small script run by `uv` in runner_service's env, which the
machine needs anyway and which already has the NATS client): checks `nvidia-smi`, `uv`, `ffmpeg`, `git`, `make` (prints the fix for each missing one, the
nvidia-linux guide's lines); connects, redeems, writes `deploy/secrets/` (0600); asks for the models folder (default
`~/helmstudio-models`); starts `GPU_HOST=<h> make runners-nvidia` (torch, and native when SGLang is found). Models are
then picked in the app (Models, Download for this host), as now. With `--stack <addr>` it joins a direct address
instead of the tunnel's `127.0.0.1`.

**Tunnel or direct.** The dialog's Link chip: **Tunnel** (default) also shows the line to run on the stack's
machine, `.tools/gpu-host-tunnel start <user>@<addr> <port>`, with the two fields typed in the dialog; **Direct**
takes an address the machine reaches (LAN, Tailscale) and puts `--stack` in the command.

**Connected.** The dialog subscribes to the hosts list it already shows (SSE `hosts`); states: Waiting (token not
used), Joining (token used, no runner yet), Connected (a hosts key `<h>.*` live), Expired (1 h, unused: New command).

## 2. Contracts (API 1.173.0)

- `POST /v1/studio/admin/hosts` `{name, label?, link: tunnel|direct, address?}` → 201 `{host, command,
  stack_command?, expires_at}` (name: `^[a-z][a-z0-9]{1,15}$`, not `mac`, `fake`, nor an existing host: 409).
- `POST /v1/studio/admin/hosts/{host}/command` → 201 the same (a new token; the old unused one is void).
- `PATCH /v1/studio/admin/hosts/{host}` `{label}` → 200 (any host, static ones too: the label is studio's).
- `DELETE /v1/studio/admin/hosts/{host}` → 204: deletes its S3 user and keys, its row (the callout refuses it), kicks
  its live connections, unloads its keys (they go offline after 30 s anyway); a static host (make-secrets) → 409
  "Remove in make-secrets".
- `GET /v1/studio/hosts` gains `label`, `added` (`app` | `config`), `join` (`waiting` | `joining` | `expired` |
  null).
- NATS: request `hosts.join.<h>` (callout-only user `join_<h>`), reply `{nats: {torch, native}, s3: {key, secret},
  tls_ca}` (no other subject carries a secret; the reply goes to the caller's inbox over TLS).
- Tool catalog: `hosts` gains `action: add | rename | remove` (+ `name`, `label`, `link`, `address`); `add` returns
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
- Direct links need the stack's TLS-only NATS and S3 ports reachable at that address (README, A real deployment);
  the app does not publish ports (everything stays on 127.0.0.1).
- The NVIDIA driver itself (join-host checks it and prints the guide's line; it never runs sudo).
- Hosts made by make-secrets (`gcp`, `fakeb`, the release stack's `gpu`) stay config hosts: Rename works, Remove says
  where to remove them.

## 5. Tests

studio Go: callout (static user passes through untouched; app host password ok; wrong password, removed host,
used token, expired token refused; permissions equal `user_block`'s for a sample host), token single use under two
concurrent redeems, rotate on re-join, remove deletes the S3 user and kicks. Contract tests (helmstudio-test):
add → redeem over NATS (a fake runner `runner-c` joins with the command's token and runs echo) → Connected → remove →
the runner's next request fails and its S3 put is denied; a second redeem of the same token refused; an expired token
(clock override) refused; a non-admin gets 403/404. web: dialog states, menu, rename, remove confirm.

## 6. Phases

1. Prove on helmstudio-test: callout with the static users untouched; SeaweedFS IAM identities beside `-s3.config`.
2. Contracts, `make gen`, `make contracts-check`.
3. studio: migration (hosts, host_joins), callout, IAM client, routes, tool; make-secrets: callout seed, `HOSTS`
   account, `auth_users`.
4. join-host; nvidia-linux guide and deploy/gpu-host README: the new first section.
5. web: button, dialog, row menu, rename, remove; design system; ContextMenus frame.
6. Review (security), fixes, gates, full `make test`.

## Open points (each with my default)

1. **Join token life:** 1 h, single use. Default 1 h.
2. **Link choices:** Tunnel and Direct both in the dialog. Default both, Tunnel selected.
3. **The command fetches the repo from GitHub** at the release tag (a clone; models come later from the app).
   Default yes; a Mac app stack offers the same command.
4. **A second Mac as a host** (MLX runners on another Mac): not in this row. Default: NVIDIA Linux and WSL2 only.
5. **Shared `HOSTS` account** for app-added hosts instead of an account per host: per-host connection caps become one
   cap for all app hosts (64); per-user subscription and payload limits stay. Default shared account.
6. **Static hosts** (`gcp`, `fakeb`, release `gpu`) stay as they are; no migration into the app. Default keep.
7. **Remove kicks at once** with a narrow system-account user for studio. Default yes (else up to the next reconnect).
8. **Label vs name:** the name is the id (fixed); Rename edits the label shown everywhere (Hosts, Models, run
   details). Default yes.
