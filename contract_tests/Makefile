-include .env
export

BASE_URL ?= http://127.0.0.1:8390
ARGS ?=
# make test: J workers (pytest-xdist, whole files per worker), then the tests marked serial alone; J=1 runs it all in
# one process, in file order
J ?= 4
# the repo pins uv 0.13.8; another uv on PATH is stood in for by uvx
UV ?= $(shell uv --version 2>/dev/null | grep -q '^uv 0.13.8' && echo uv || echo 'uvx --from uv==0.13.8 uv')

.PHONY: venv test collect lint check-contracts

venv:
	$(UV) sync --frozen

check-contracts:   # validate ../contracts (schemas, fixtures, openapi.yaml)
	.venv/bin/python ../contracts/check.py

# exit 5 (nothing selected: a T= with no serial or no parallel tests) is not a failure unless both parts had nothing
test:
ifeq ($(J),1)
	.venv/bin/pytest $(ARGS)
else
	@KEEP_API_KEY=1 .venv/bin/pytest -n $(J) --dist loadfile -m "not serial" $(ARGS); a=$$?; \
	  echo "--- serial part"; .venv/bin/pytest -p no:xdist -m serial $(ARGS); b=$$?; \
	  [ $$a -eq 5 ] && [ $$b -eq 5 ] && exit 5; \
	  { [ $$a -eq 0 ] || [ $$a -eq 5 ]; } && { [ $$b -eq 0 ] || [ $$b -eq 5 ]; }
endif

collect:           # no stack needed: every test imports and is found
	.venv/bin/pytest --collect-only -q

lint:
	uvx ruff@0.17.5 check . && uvx ruff@0.17.5 format --check .
