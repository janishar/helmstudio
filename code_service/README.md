# code_service

The code workspace for code shots (plan 59 phase 2; contracts/README.md "Code shots: the writer"). Two containers
from this folder (deploy/compose/code.yml):

- **code** (`Dockerfile` target `service`): answers `req.code.ws` on `code.ws.<op>` for pipelines only (open, write,
  read, list, run, check, stills, pack, drop). Holds the secrets (NATS user `code`, the object store's `code`
  identity: u/*/code/* only) and is the only one on a network (`code-net`, internal). Never runs AI code, never
  calls a model or the internet. Every key it reads or writes is under the request's `u/<owner_id>/code/<run_id>/`;
  the job folder is touched through `files.py` only (never through a link).
- **code-exec** (target `exec`): the agent (`exec/agent.py`, root with SETUID, SETGID, CHOWN, FOWNER and KILL only)
  runs every script and the stills browser (`exec/page.py`, Chromium with SwiftShader) as the job's slot user, with
  no network, no secrets, no capabilities, rlimits, two cores and a memory, time and disk watch. Its tool set:
  `tools/` (Python and Node lockfiles) and Debian's ffmpeg.

```sh
make test     # unit tests, then the sandbox tests in their own throwaway stack (builds both images)
make lint
make gen      # the schemas it checks against, from contracts/
```

The sandbox tests (`tests/docker`, project `helmstudio-code-escape`) try every escape a job or a page could: the
network (by name and address, TCP, UDP, DNS, from Python, Node, ffmpeg and a page), secrets, the agent's
environment and socket, another job's folder, links out of the folder, a fork bomb, a full disk, a memory bomb, a
CPU spin, a process left behind, ptrace. Each must fail, with the other job and the agent still answering.
