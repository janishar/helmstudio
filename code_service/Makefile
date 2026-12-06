.PHONY: dev test unit docker lint gen image
# uv 0.13.8 is required (pyproject [tool.uv] required-version); `uvx --from uv==0.13.8 uv` stands in for an older uv
UV ?= $(shell uv --version 2>/dev/null | grep -q '^uv 0.13.8' && echo uv || echo 'uvx --from uv==0.13.8 uv')
# the sandbox tests' own throwaway project (never the dev or test stack): code-exec with small caps, a code container
# running them, a decoy service on code-net to reach for
ESCAPE := docker compose -p helmstudio-code-escape -f tests/docker/compose.yml

# needs NATS (the code user), the object store and code-exec's agent socket (CODE_WORK): compose runs it
dev:
	set -a; [ -f .env ] && . ./.env; set +a; $(UV) run python main.py

# the unit tests, then the sandbox's: escapes, caps and stills in the real containers (builds both images)
test: unit docker

unit:
	$(UV) run pytest -q --ignore=tests/docker

docker:
	$(ESCAPE) build
	$(ESCAPE) run --rm -T tests; s=$$?; $(ESCAPE) down -v --remove-orphans >/dev/null 2>&1; exit $$s

lint:
	$(UV) lock --check
	cd exec && $(UV) lock --check
	cd tools && $(UV) lock --check
	$(UV) run ruff check .
	$(UV) run ruff format --check .

# the schemas it checks against, copied from contracts/ (committed; tests/test_gen.py fails when they drift)
gen:
	rm -rf gen && mkdir -p gen/messages gen/code
	cp ../contracts/messages/req.code.ws.schema.json ../contracts/messages/defs.schema.json gen/messages/
	cp ../contracts/code/manifest.schema.json gen/code/

image:
	docker build --target service -t helmstudio/code:dev .
	docker build --target exec -t helmstudio/code-exec:dev .
