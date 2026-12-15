# helmstudio: the whole stack from the repo root. Each service has its own Makefile (test and lint; dev and gen where
# they apply).
# The dev stack is compose project helmstudio (Kong on 127.0.0.1:8300); the contract suite runs on its own project,
# helmstudio-test (Kong on 8390, Postgres on 5464, image tag gate), never on the dev stack.

# STACK_TLS=on (here or in deploy/.env) adds deploy/compose/tls.yml to the dev stack: TLS for NATS and S3 (GPU hosts)
STACK_TLS ?= $(shell sed -n 's/^STACK_TLS=//p' deploy/.env 2>/dev/null)
# STACK_LINK=<addr> (here or in deploy/.env; plan 83, the direct link): a tailnet or LAN address the stack also listens
# on, TLS only: deploy/compose/link.yml (and tls.yml); make-secrets puts it in the cert's names
STACK_LINK ?= $(shell sed -n 's/^STACK_LINK=//p' deploy/.env 2>/dev/null)
# Compose publishes the link's ports on an IP only: a name is resolved here to its IPv4 (STACK_LINK_BIND, unless set).
# It must resolve to exactly one non-loopback IPv4 (a .local name of this Mac may also give 127.0.0.1 and a VM
# bridge's), else make stops with a reason: set STACK_LINK_BIND to the address the other machines reach
LINK_BIND = $(or $(STACK_LINK_BIND),$(shell python3 -c 'import socket as s, sys; a = list(dict.fromkeys(i[4][0] for i in \
  s.getaddrinfo(sys.argv[1], None, s.AF_INET) if not i[4][0].startswith("127."))); sys.exit(len(a) != 1 or print(a[0]))' \
  '$(STACK_LINK)' 2>/dev/null),$(error STACK_LINK=$(STACK_LINK) does not resolve to one non-loopback IPv4 here: set \
  STACK_LINK_BIND=<its IPv4>))
DEV  = STACK_LINK=$(STACK_LINK) $(if $(STACK_LINK),STACK_LINK_BIND=$(LINK_BIND)) docker compose -f deploy/docker-compose.yml -f deploy/compose/fake.yml -f deploy/compose/dev-remote.yml $(if $(or $(filter on,$(STACK_TLS)),$(STACK_LINK)),-f deploy/compose/tls.yml) $(if $(STACK_LINK),-f deploy/compose/link.yml)
# the test stack turns remote models on: its pipelines trusts only the fake OpenAI server's certificate (fake.yml);
# TLS is always on in it (tls.yml): the fake runner joins over tls:// and https://
TEST := STACK_LINK= KONG_HTTP_PORT=8390 POSTGRES_HOST_PORT=5464 NATS_HOST_PORT=4323 S3_HOST_PORT=8434 S3_TLS_HOST_PORT=8444 \
        HELM_NET=172.30.98 IMAGE_TAG=gate REMOTE_MODELS=on \
        docker compose -p helmstudio-test -f deploy/docker-compose.yml -f deploy/compose/fake.yml -f deploy/compose/tls.yml -f deploy/compose/test-admin.yml
# Production on this Mac (docs/plan/26-production.md): project helmstudio-prod, the base file and prod.yml only (no
# fakes), its own ports, network, volumes, image tag and secrets folder (deploy/secrets-prod); the admin from
# auth_service/.env as on the dev stack
PROD_ENV := STACK_LINK= HELM_SECRETS=secrets-prod KONG_HTTP_PORT=8400 POSTGRES_HOST_PORT=5465 NATS_HOST_PORT=4324 S3_HOST_PORT=8435 \
        S3_TLS_HOST_PORT=8445 HELM_NET=172.30.99 IMAGE_TAG=prod SERVER_HOSTS=
PROD := $(PROD_ENV) docker compose -p helmstudio-prod -f deploy/docker-compose.yml -f deploy/compose/prod.yml
# the test admin set by deploy/compose/test-admin.yml (test stack only)
TEST_ADMIN := ADMIN_EMAIL=admin@helm.test ADMIN_PASSWORD="$${HELM_TEST_ADMIN_PASSWORD:-helm test admin pass 1}"

.PHONY: secrets envs build up dev down logs ps contracts-check test resilience test-down prod prod-secrets prod-down \
        prod-logs prod-ps runners runner-torch runner-mlx runner-native runner-code runners-stop runners-nvidia runners-nvidia-stop sglang h3 zonos3 pipersr \
        gpu-host-secrets gpu-host-reload gpu-host-tunnel gpu-host-tunnel-stop

secrets:          ## deploy/secrets/ (git-ignored); never overwrites
	STACK_LINK=$(STACK_LINK) .tools/make-secrets

envs:             ## every missing .env / .test.env from its example
	.tools/copy-envs

build: secrets envs
	$(DEV) build

# A running nats keeps the config it started with: before every up, when a file it reads (deploy/nats/, its secrets)
# is newer than its start (/tmp/started, written by its entrypoint), nats restarts. Not a HUP: a reload leaves a new GPU
# host account's imports unwired, and a HUP done earlier (by hand, or one that ended late) would hide the change from
# a before/after digest check.
# $(call nats_reload,<compose command>)
define nats_reload
-@[ -n "$$($(1) exec -T nats find /etc/nats/ /run/secrets/ -newer /tmp/started 2>/dev/null | head -1)" ] && \
  echo "nats config changed: restarting nats" && $(1) restart nats; :
endef

# API 1.64: ~/.helm/plugins (HELM_HOME overrides ~/.helm) exists before compose mounts it, so Docker never makes it as root
HELM_PLUGINS = mkdir -p "$${HELM_HOME:-$$HOME/.helm}/plugins" && chmod 700 "$${HELM_HOME:-$$HOME/.helm}"

up: secrets envs  ## build and start the stack (fake runner), wait until healthy
	$(HELM_PLUGINS)
	$(call nats_reload,$(DEV))
	$(DEV) up -d --build --wait

dev: up

down:             ## stop the stack; data volumes stay
	$(DEV) down

logs:             ## make logs s=studio (s empty = every service)
	$(DEV) logs -f --tail=100 $(s)

ps:
	$(DEV) ps

prod-secrets:     ## deploy/secrets-prod/ (git-ignored, its own keys; never overwrites)
	$(PROD_ENV) .tools/make-secrets

prod: prod-secrets envs  ## production on this Mac: build the images (tag prod), start, wait until healthy (Kong 8400)
	$(HELM_PLUGINS)
	$(call nats_reload,$(PROD))
	$(PROD) up -d --build --wait

prod-down:        ## stop production; its data volumes stay
	$(PROD) down

prod-logs:        ## make prod-logs s=studio (s empty = every service)
	$(PROD) logs -f --tail=100 $(s)

prod-ps:
	$(PROD) ps

contract_tests/.venv: contract_tests/uv.lock   # synced again when the lockfile changed
	$(MAKE) -C contract_tests venv
	touch $@

contracts-check: contract_tests/.venv   ## schemas, fixtures, openapi.yaml (no stack needed)
	$(MAKE) -C contract_tests check-contracts

test: secrets envs contract_tests/.venv  ## the contract suite on the helmstudio-test stack (4 workers, then the serial tests; J=1: one at a time); T="tests/test_x.py" runs only those
	$(call nats_reload,$(TEST))
	$(TEST) up -d --build --wait
	$(TEST) --profile hosts create runner-b   # the second fake host: test_hosts.py starts and stops it
	key=$$($(TEST) run --rm -T auth apikey contract) && \
	  $(MAKE) -C contract_tests test ARGS="$(T)" BASE_URL=http://localhost:8390 API_KEY="$$key" CONTRACT_SCHEMAS=1 $(TEST_ADMIN)

resilience: secrets envs  ## contract_tests/resilience.sh on the helmstudio-test stack (restarts its services); SCENARIOS="a b" runs only those
	$(call nats_reload,$(TEST))
	$(TEST) up -d --build --wait
	key=$$($(TEST) run --rm -T auth apikey contract) && API_KEY="$$key" $(TEST_ADMIN) contract_tests/resilience.sh $(SCENARIOS)

test-down:        ## stop the test stack; its volumes stay
	$(TEST) down

# The native runners of this Mac outside Docker, host mac: env torch (the torch packs; uv project runner_service/),
# env mlx (the mlx packs; uv project runner_service/envs/mlx) and env native (packs that run a native binary as a child
# process, MiniMax H3's h3, Revoice's child; uv project runner_service/, the venv the torch env syncs) and env code (code
# shots: a page drawn by a headless browser, plan 59; uv project runner_service/envs/code), joined to the dev stack through the loopback ports
# compose publishes (NATS_HOST_PORT, S3_HOST_PORT). Each runs in the background with its own pid file and log,
# runner_service/.run/runner-mac-<env>.{pid,log}; the pid file names a small sh supervisor that restarts the runner
# after a stall (exit 70) or a SIGKILL (137: jetsam) and stops it on SIGTERM (make runners-stop).
# One GPU, one memory budget (contracts/README.md, Two envs on one host): studio's dispatcher admits runs against the
# host's budget and asks an env to unload named components (runner.unload) to make room.
RUN_DIR := runner_service/.run
# runner_service pins uv 0.13.8; an older uv on PATH is stood in for by uvx (the command line still holds "uv run")
UV ?= $(shell uv --version 2>/dev/null | grep -q '^uv 0.13.8' && echo uv || echo 'uvx --from uv==0.13.8 uv')
# STACK=prod joins them to production (make prod) instead of the dev stack: its secrets and loopback ports.
# STACK=release (runners-nvidia only): the Docker release stack (deploy/release/compose.yml), its runner credentials
# copied out of its keys volume into deploy/secrets-release (git-ignored) on every start
STACK ?= dev
SECRETS := $(CURDIR)/deploy/$(if $(filter prod,$(STACK)),secrets-prod,$(if $(filter release,$(STACK)),secrets-release,secrets))
RUNNER_S3 := $(if $(filter prod,$(STACK)),8435,$${S3_HOST_PORT:-8433})
# the revoice and seedvr2 extras (plans 47, 48) ride on the torch env's venv: the native env runs their children on it
UV_RUN_torch := run --extra torch --extra revoice --extra seedvr2 --extra yue2
UV_RUN_mlx := run --project envs/mlx --extra llm --extra ace-music
UV_RUN_native := run
UV_RUN_code := run --project envs/code
HEALTH_PORT_torch := 8091   # each runner's GET /health on 0.0.0.0 (envs on one Mac need their own ports)
HEALTH_PORT_mlx := 8092
HEALTH_PORT_native := 8093
HEALTH_PORT_code := 8094
# API 1.67: the native runner starts the plugins that start themselves (the repo's plugins/, then ~/.helm/plugins)
PLUGINS_native := RUNNER_PLUGINS=on RUNNER_PLUGINS_DIRS=$(CURDIR)/plugins:$${HELM_HOME:-$$HOME/.helm}/plugins

# HOST=<h> (plan 83): an app-added Mac host (Settings › Studio › Hosts, Add a machine; .tools/join-host wrote its
# credentials): envs torch, mlx and native (no code: Code shots stay on the stack's Mac), over TLS to the stack (the
# tunnel or the link) with the stack's CA, its NATS users runner_<h>_<e>, its S3 key and deploy/secrets/host_<h>.env
# (S3_ENDPOINT, NATS_INBOX_PREFIX, HELMSTUDIO_MODELS). Default mac: this Mac, as before.
HOST ?= mac
APP_HOST := $(filter-out mac,$(HOST))
HOST_ENV := $(SECRETS)/host_$(HOST).env
runners: runner-torch runner-mlx runner-native $(if $(APP_HOST),,runner-code)  ## the native runners in the background (needs make up, or make prod with STACK=prod; HOST=<h>: an app-added Mac); make runners-stop stops them

# the native env runs the vendored h3 (runner_service/vendor/h3c, pinned h3.c) and zonos3-server
# (runner_service/vendor/zonos3): make rebuilds them only when a source changed
runner-native: h3 zonos3 pipersr

h3:               ## build the vendored h3 binary (Command Line Tools clang; about 1 s)
	$(MAKE) -C runner_service/vendor/h3c -j8 h3

zonos3:           ## build the vendored zonos3-server (cmake, offline; under 2 minutes from clean)
	$(MAKE) -C runner_service zonos3

pipersr:          ## build the pipersr Core ML caller (swiftc; Natural upscale, plan 82)
	$(MAKE) -C runner_service pipersr

runner-torch runner-mlx runner-native runner-code: runner-%: $(if $(APP_HOST),,$(if $(filter prod,$(STACK)),prod-secrets,secrets))  ## one native runner (env torch, mlx, native or code) in the background
	@$(if $(APP_HOST),[ -f $(HOST_ENV) ] || { echo "no credentials for host $(HOST): .tools/join-host <token>"; exit 2; }; \
	  set -a && . $(HOST_ENV) && set +a &&) \
	env RUNNER_HOST=$(HOST) RUNNER_ENV=$* HEALTH_PORT=$(HEALTH_PORT_$*) NATS_URL_FILE=$(SECRETS)/nats_runner_$(HOST)_$*_url \
	  $(if $(APP_HOST),S3_ENDPOINT=$$S3_ENDPOINT NATS_CA_FILE=$(SECRETS)/tls_ca S3_CA_FILE=$(SECRETS)/tls_ca \
	  NATS_INBOX_PREFIX=$$NATS_INBOX_PREFIX S3_ACCESS_KEY_ID_FILE=$(SECRETS)/s3_runner_$(HOST)_access_key_id \
	  S3_SECRET_ACCESS_KEY_FILE=$(SECRETS)/s3_runner_$(HOST)_secret_access_key, \
	  S3_ENDPOINT=http://127.0.0.1:$(RUNNER_S3) \
	  S3_ACCESS_KEY_ID_FILE=$(SECRETS)/s3_access_key_id S3_SECRET_ACCESS_KEY_FILE=$(SECRETS)/s3_secret_access_key) \
	  S3_BUCKET=$${S3_BUCKET:-helmstudio} \
	  HELMSTUDIO_MODELS=$${HELMSTUDIO_MODELS:-$$HOME/GenAI/models} CONTRACTS_DIR=$(CURDIR)/contracts \
	  $(if $(APP_HOST),,$(PLUGINS_$*)) .tools/runner $* runner-$(HOST)-$* $(UV) $(UV_RUN_$*) python main.py

runners-stop:     ## stops the native runners (each by its pid file; only a process make started)
	@for env in torch mlx native code; do f=$(RUN_DIR)/runner-$(HOST)-$$env.pid; pid=$$(cat $$f 2>/dev/null) || continue; \
	if ps -p $$pid -o command= | grep -q 'uv run'; then kill $$pid && echo "stopped runner $$env ($$pid)"; \
	else echo "runner $$env ($$pid) is not running"; fi; rm -f $$f; done
	@# API 1.67: plugin groups a killed runner left (pid = group), only while the process's cwd is that plugin's folder
	@for f in $${HELM_HOME:-$$HOME/.helm}/run/*.pid; do [ -f "$$f" ] || continue; pid=$$(cat $$f); n=$$(basename $$f .pid); \
	if [ -n "$$(ps -o command= -p $$pid)" ] && lsof -a -d cwd -p $$pid -Fn | grep -q "/plugins/$$n$$"; then \
	kill -TERM -- -$$pid && echo "stopped plugin $$n ($$pid)"; fi; rm -f $$f; done

# Remote GPU hosts (deploy/gpu-host/README.md; contracts/README.md, A remote GPU host). Each has its own NATS user
# runner_<h>_torch and S3 identity runner-<h>, made by .tools/make-secrets; a running dev stack takes a new host
# without a restart of the stack: NATS reloads (and restarts when its accounts changed), SeaweedFS (identities)
# restarts alone.
# The runners of a Linux NVIDIA machine (or WSL2) on the host, from source (docs/guides/nvidia-linux.md): no CUDA
# image ships. Env torch always; env native when SGLang is found (SGLANG_BIN, else ~/sglang from make sglang, else
# `sglang` on PATH) or zonos3-server is (on Linux fetched first when missing: runner_service make zonos3-get). Host GPU_HOST
# (default: the first of GPU_HOSTS, else the one GPU host deploy/secrets has, else the short hostname) with the NATS user and S3 identity that
# make up GPU_HOSTS=<h> made, over plain nats:// and http:// on 127.0.0.1 (this machine's stack: no tunnel, no TLS).
# Logs and pid files as the Mac's: runner_service/.run/runner-<h>-<env>.{pid,log}; make runners-nvidia-stop.
# An app-added host (plan 83: deploy/secrets/host_<h>.env from .tools/join-host) uses its own URL files instead: TLS
# through the tunnel or the link, the stack's CA (tls_ca), its inbox prefix and S3 endpoint from that file.
GPU_HOST ?= $(or $(firstword $(GPU_HOSTS)),$(if $(filter release,$(STACK)),$(or $(HELMSTUDIO_GPU_HOST),gpu)),$(shell ls $(SECRETS) 2>/dev/null | sed -n 's/^nats_runner_\([a-z0-9]*\)_torch_password$$/\1/p' | grep -vx mac | head -1),$(shell hostname -s | tr A-Z a-z | tr -cd a-z0-9))
SGLANG_HOME ?= $(HOME)/sglang
SGLANG_BIN ?= $(if $(wildcard $(SGLANG_HOME)/bin/sglang),$(SGLANG_HOME)/bin/sglang)
SGLANG_FOUND = $(or $(SGLANG_BIN),$(shell command -v sglang))
# SGLang 0.5.23 (MiniMax H3 Base fp8) in its own venv on uv's own Python 3.12 (it carries Python.h: no python3.12-dev).
# The cu13 links its kernels need are made by the runner at the first run (sgl.preflight); this checks the rest.
sglang:           ## SGLang for MiniMax H3 Base fp8 on an NVIDIA Linux host, in SGLANG_HOME (default ~/sglang)
	$(UV) venv --allow-existing --python 3.12 --python-preference only-managed $(SGLANG_HOME)
	VIRTUAL_ENV=$(SGLANG_HOME) $(UV) pip sync runner_service/sglang-requirements.txt
	@command -v gcc >/dev/null && command -v g++ >/dev/null || \
	  echo "SGLang compiles its kernels with gcc and g++: sudo apt install build-essential"
	@h=$$(hostname); [ $${#h} -le 63 ] || \
	  echo "the hostname $${#h} characters long breaks SGLang's start: sudo hostnamectl set-hostname gpu1"
	@echo "SGLang is in $(SGLANG_HOME); make runners-nvidia finds it there"

runners-nvidia:   ## the NVIDIA host runners in the background (needs make up GPU_HOSTS=<h>, or STACK=release); GPU_HOST=<h>, SGLANG_BIN, HELMSTUDIO_MODELS
	@h=$(GPU_HOST); app=$$([ -f $(SECRETS)/host_$${h}.env ] && echo 1); \
	[ -n "$$app" ] || { :; $(if $(filter release,$(STACK)),mkdir -p $(SECRETS) && chmod 700 $(SECRETS) && \
	docker run --rm -v $${HELMSTUDIO_PROJECT:-helmstudio}_keys:/k:ro -v $(SECRETS):/o --entrypoint sh nats:2.15.3-alpine3.22 \
	  -c "cp /k/nats_runner_$${h}_*_password /k/s3_runner_$${h}_* /o/ && chown $$(id -u):$$(id -g) /o/* && chmod 600 /o/*" || exit 2;) }; [ -f $(SECRETS)/nats_runner_$${h}_torch_password ] || { echo "no credentials for host $$h: make up GPU_HOSTS=$$h"; exit 2; }; \
	z=runner_service/vendor/zonos3/build/zonos3-server; [ "$$(uname -s)" != Linux ] || [ -x $$z ] || \
	  $(MAKE) --no-print-directory -C runner_service zonos3-get || true; \
	envs=torch; if [ -n "$(SGLANG_FOUND)" ] || [ -x $$z ]; then envs="torch native"; fi; \
	for e in $$envs; do \
	if [ -n "$$app" ]; then url=$(SECRETS)/nats_runner_$${h}_$${e}_url; s3=; \
	else url=$(SECRETS)/nats_runner_$${h}_$${e}_local_url; s3=http://127.0.0.1:$${S3_HOST_PORT:-8433}; \
	(umask 077; printf 'nats://runner_%s_%s:%s@127.0.0.1:%s' $$h $$e "$$(cat $(SECRETS)/nats_runner_$${h}_$${e}_password)" \
	  "$${NATS_HOST_PORT:-4322}" > $$url); fi; \
	port=$$([ $$e = torch ] && echo $(HEALTH_PORT_torch) || echo $(HEALTH_PORT_native)); \
	uvrun=$$([ $$e = torch ] && echo '$(UV_RUN_torch)' || echo '$(UV_RUN_native)'); \
	( [ -z "$$app" ] || { set -a && . $(SECRETS)/host_$${h}.env && set +a && \
	  export NATS_CA_FILE=$(SECRETS)/tls_ca S3_CA_FILE=$(SECRETS)/tls_ca; }; \
	env RUNNER_HOST=$$h RUNNER_ENV=$$e HEALTH_PORT=$$port NATS_URL_FILE=$$url \
	  S3_ENDPOINT=$${s3:-$$S3_ENDPOINT} S3_BUCKET=$${S3_BUCKET:-helmstudio} \
	  S3_ACCESS_KEY_ID_FILE=$(SECRETS)/s3_runner_$${h}_access_key_id \
	  S3_SECRET_ACCESS_KEY_FILE=$(SECRETS)/s3_runner_$${h}_secret_access_key HF_HUB_DISABLE_XET=1 \
	  HELMSTUDIO_MODELS=$${HELMSTUDIO_MODELS:-$$HOME/GenAI/models} CONTRACTS_DIR=$(CURDIR)/contracts \
	  $(if $(SGLANG_BIN),SGLANG_BIN=$(SGLANG_BIN)) .tools/runner $$e runner-$$h-$$e $(UV) $$uvrun python main.py ); done

runners-nvidia-stop: ## stops the NVIDIA host runners (by their pid files)
	@for f in $(RUN_DIR)/runner-$(GPU_HOST)-*.pid; do [ -f "$$f" ] || continue; pid=$$(cat $$f); \
	if ps -p $$pid -o command= | grep -q 'uv run'; then kill $$pid && echo "stopped $$f ($$pid)"; fi; rm -f $$f; done

gpu-host-secrets: ## a GPU host's credentials (GPU_HOSTS="gcp"; default: those that exist, else gcp), then gpu-host-reload
	GPU_HOSTS="$(GPU_HOSTS)" .tools/make-secrets
	@$(MAKE) --no-print-directory gpu-host-reload

gpu-host-reload:  ## the running dev stack picks up the GPU hosts' users and identities (only services already running)
	$(call nats_reload,$(DEV))
	@if [ -n "$$($(DEV) ps -q seaweedfs 2>/dev/null)" ]; then $(DEV) restart seaweedfs; fi

# The test rig: an SSH reverse tunnel from this machine puts the dev stack's NATS and S3 https (STACK_TLS=on) on the
# GPU host's loopback (127.0.0.1:4222 and :8333); no port of this machine is on the internet. Never run by make up.
gpu-host-tunnel:  ## make gpu-host-tunnel VM=<instance> ZONE=<zone>: the tunnel in the background (restarts on drop)
	@[ -n "$(VM)" ] && [ -n "$(ZONE)" ] || { echo "usage: make gpu-host-tunnel VM=<instance> ZONE=<zone>"; exit 2; }
	.tools/gpu-host-tunnel start $(VM) $(ZONE)

gpu-host-tunnel-stop: ## stops the tunnel (by its pid file; only a process the helper started)
	.tools/gpu-host-tunnel stop
