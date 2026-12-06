# Contributing

helmstudio is a local-first studio for AI images, video and audio ([README](README.md), docs at
[helmstudio.in](https://helmstudio.in)). Small, focused pull requests are welcome. Please follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

You need a Mac (Apple Silicon) with Docker (OrbStack or Docker Desktop), `make` and `openssl`. Details are in the
README's quick start.

```sh
git clone https://github.com/janishar/helmstudio.git && cd helmstudio
make envs        # .env files from their examples
make up          # secrets, build, start, wait until healthy
make runners     # native model runners (optional)
```

Open http://localhost:8300. Linux and Windows hosts: see [docs/](docs/).

## Rules

- **Contracts first.** `contracts/` is the one source for everything that crosses a service boundary. Change it first,
  then the services, then run `make contracts-check`. Run `make gen` where a service needs generated files.
- **Services are isolated.** Each service has its own dependencies, lockfile, `.env.example`, Dockerfile and Makefile.
  No service imports another's code.
- **Go first for a new service.** Use another language only where Go can't do the job well, and say why in its plan.
- **Gates.** Run the touched service's `make test lint`, `make contracts-check`, and the contract tests the change
  touches (`make test T="tests/test_x.py"` in `contract_tests/`). Tests never run against the dev stack; they use
  `helmstudio-test`.
- **No secrets.** Never commit keys or `.env` files. `.env.example` holds placeholders only.
- **Docs live under `docs/`**, by topic. No loose plan files at the root.
- **UI:** as few words as possible, one thing per line. Follow the design system in
  [docs/design-system/](docs/design-system/) and update it when an element changes. New things you act on ship with a
  right-click menu.

## Branches and pull requests

- Branch from the current alpha branch and open the PR against it (see the latest file in
  [docs/release/](docs/release/)). Releases are cut from `main` by the maintainer.
- Add a row to the current alpha's release list (`docs/release/<alpha>.md`) for every change.
- Fill in the pull request template.

## Commits

One change per commit. Start with the area, then say what changed in plain words, for example
`Magic: Send to timeline keeps the vertical aspect`. Mention the release list row where there is one.

## Reports

Bugs and ideas: use the issue forms. Vulnerabilities: see [SECURITY.md](SECURITY.md), never a public issue.
