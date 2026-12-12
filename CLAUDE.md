# CLAUDE.md — working rules for this repo

- **Read first:** [docs/README.md](docs/README.md) and the plan section for your area; the service architecture is
  [docs/plan/13-services.md](docs/plan/13-services.md), versions are owned by
  [docs/plan/14-dependencies.md](docs/plan/14-dependencies.md). Build only the current milestone
  ([docs/plan/08-milestones.md](docs/plan/08-milestones.md)): no scaffolding for later ones.
- **Contracts first.** [contracts/](contracts/) is the single source for everything that crosses a service boundary
  (`openapi.yaml`, `messages/`, `registry.schema.json`). Change the contract first, then the services, then run
  `make contracts-check`. Services regenerate or copy what they need with `make gen` and commit it.
- **Services are isolated.** Each `*_service/`, `kong/`, `cli/` and `contract_tests/` has its own dependencies,
  lockfile, `.env` / `.env.example`, Dockerfile and Makefile. Services never import each other's code or read each
  other's `.env`; `deploy/.env` holds only compose-level values. No root virtualenv, `node_modules` or Go workspace.
- **Go first for a new service.** Every new service is evaluated for Go before anything else (studio's patterns and
  `helmgo`); another language only where Go can't do the job well, the reason written in its plan (owner, 2026-12-06:
  "we will first evaluate go for any new service"). code_service stays Python (Playwright stills).
- **Gates** before calling work done, tiered (owner, 2026-11-24; the full suite takes ~18 min: 4 workers, then the
  serial tests (plan 55); `make test J=1` runs it one test at a time, ~23 min):
  - **Every change:** the touched service's `make test lint`, `make contracts-check`, and only the contract tests
    the change touches: `make test T="tests/test_x.py tests/test_y.py"` (find them by grepping `contract_tests/tests`
    for the routes, messages and texts changed). Go DB tests need `.tools/test-db`.
  - **A feature or plan built:** the full `make test` once, at the end of the build (not after every fix).
  - **Before pushing a day's run of small changes** that never had a full run: the full `make test` once.
  - **Every new feature, once it is on dev:** a real user test, one case per feature, driven in the in-app browser
    pane where the owner watches, end to end as a user; the owner signs in (owner, 2026-12-09: "make this rule for
    any new feature").
- **Safety.** Tests never run against the dev stack (`helmstudio`, Kong 8300, Postgres 5463) or its volumes; they use
  `helmstudio-test` (8390 / 5464), scratch databases and fake mode. Never `down -v` a stack you did not create.
- **Never commit secrets.** Secrets are files in `deploy/secrets/` (`.tools/make-secrets`), read through `X_FILE`;
  `.env` files are git-ignored and `.env.example` files hold placeholders only. Never print keys from them.
- **Patterns kept from the reference:** errors are `{"detail": string}`; another user's id is 404; long work is 202;
  owner scoping by row-level security (`WithUser`); outbox → `CMD` → worker → `EVT` → projector → SSE; object keys
  under `u/<owner_id>/`, never bytes or URLs in messages.
- **Right-click menus.** Every new feature that adds something you act on (a card, a row, a block, a clip, a node) ships
  with its right-click menu in the shared menu, and its board shows that menu (owner, 2026-11-26: "new features will come
  with menu as well in future"; docs/mock/ContextMenus.dc.html).
- **Design system.** [docs/design-system/](docs/design-system/) (tokens, type, components, card looks, right-click
  menu) is the reference for every UI element: boards and code use it, and every new or changed UI element updates it in
  the same piece of work (owner, 2026-11-27: "we will always refer to that system for ui element and keep it uptodate to
  new additoin or changes"). The repo copy is the source; the claude.ai artifacts (the
  [Design System](https://claude.ai/artifact/ACz7ZcQyjdZ6NVFZc95Rk9) and the boards canvas) are not updated per change
  (owner, 2026-12-11: "you work with option 2"); syncing them is a backlog item. Boards are viewed on the local boards
  server (port 8455).
- **Less words in the UI.** Every board, mock and screen uses as few words as possible: one thing per line, no helper
  sentences or repeated context, only what the user needs to decide or act (owner, 2026-11-30: "make it a global rule to
  be less verbose"; design system "Content fundamentals").
- **Dialogs without scrolling.** Plan every dialog to fit one screen (1440 × 900) wherever it can: rarely changed
  settings as chips with popups, secondary content in tabs, the main input growing to fill its column; scroll only a list
  that can grow, inside its own pane (owner, 2026-12-01: "add rule to always plan dialog with no scrolling as much as
  posible"; plan 53, docs/mock/BlockDialog.dc.html).
- **Official prompt guide for every new model.** Adding an image, video or audio model (a pack or a family): first find
  its official prompt guide (the maker's docs, model card, repo README, its prompt-enhancer system prompt), and write
  the pack's `assistant.md` and studio's prompts for it from that, with the sources linked (owner, 2026-12-01: "add the
  rule to find official prompt guide when we add new image or video model").
- **Docs live under docs/**, organised by topic; never a loose plan or spec file at the root.
