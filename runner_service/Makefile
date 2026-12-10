.PHONY: dev test test-torch test-code lint gen image image-cuda h3 h3-int8 ideogram-int8 ltx-int8 zonos3 zonos3-cuda zonos3-get revoice seedvr2 code-render sheetsage
# uv 0.13.8 is required (pyproject [tool.uv] required-version); `uvx --from uv==0.13.8 uv` stands in for an older uv
UV ?= $(shell uv --version 2>/dev/null | grep -q '^uv 0.13.8' && echo uv || echo 'uvx --from uv==0.13.8 uv')

# needs NATS (CMD/EVT/DLQ streams, KV registry/hosts/cancels) and S3 reachable with the values in .env
dev:
	set -a; [ -f .env ] && . ./.env; set +a; $(UV) run python main.py

# unit tests: no NATS, no S3
test:
	$(UV) run pytest -q

# the torch env: unit tests including the torch loader (CPU/MPS, tiny tensors); `-m gpu` loads real weights. The
# revoice and seedvr2 extras go with it: uv sync is exact, a sync without them would remove their packages
test-torch:
	$(UV) sync --extra torch --extra revoice --extra seedvr2 --extra yue2
	$(UV) run --extra torch --extra revoice --extra seedvr2 --extra yue2 pytest -q

# the code env (plan 59, uv project envs/code: Playwright): the code pack's tests with real pages, goldens and page
# escapes (needs the headless shell: make code-render); test_code.py also runs in `make test`
test-code: code-render
	$(UV) run --project envs/code pytest -q tests/test_code.py tests/test_code_render.py

# YuE2 Cover's SheetSage2 env (plan 69 phase 4, uv project envs/sheetsage: Python 3.11, torch 2.8): the transcribe stage
# runs its child on this venv's Python. Dev and source installs only (the Mac app does not set it up: decision 11)
sheetsage:
	$(UV) sync --project envs/sheetsage

lint:
	$(UV) run ruff check .
	$(UV) run ruff format --check .

# message and registry schemas, copied from contracts/ (committed; tests/test_registry.py fails when they drift).
# The registry values come from the packs; tests/test_packs.py compares them with the canonical fixtures.
gen:
	rm -rf gen && mkdir -p gen/messages
	cp ../contracts/messages/*.schema.json gen/messages/
	cp ../contracts/registry.schema.json gen/
	mkdir -p gen/code && cp ../contracts/code/*.schema.json gen/code/

# the env native's binary (packs/minimax_h3): the pinned h3.c in vendor/h3c (VERSION), Apple clang, about 1 s; it runs
# with cwd = vendor/h3c (h3_shaders.metal is compiled at run time). Needs Metal: macOS only.
h3:
	$(MAKE) -C vendor/h3c -j8 h3

# plan 71: the int8 variants' folders (base-int8 of minimax_h3 and minimax_h3_image) from the bf16 ones, about 3 min
# warm: h3 --save-int8 for both transformers (h3's own quantizer: bit for bit what it holds today),
# tools/int8_export.py for the shared text encoder and H3 Image's transformer (the torch loader's quantizer), the rest
# cloned (APFS cp -c: no extra space, and it outlives the bf16 folders; H3 Image's 2.3 GB copied: it may sit on another
# disk behind a link). ~165 GB written; the bf16 folders stay. INT8_MODELS: the models folder.
INT8_MODELS ?= $(or $(HELMSTUDIO_MODELS),$(HOME)/GenAI/models)
H3_INT8 := $(INT8_MODELS)/MiniMax-H3-int8
H3I_INT8 := $(INT8_MODELS)/MiniMax-H3-Image-int8
h3-int8: h3
	cd vendor/h3c && for p in FL2VA Ref2VA; do ./h3 --save-int8 "$(INT8_MODELS)/MiniMax-H3/$$p/transformer" -o "$(H3_INT8)/$$p/transformer" || exit 1; done
	$(UV) run --extra torch python tools/int8_export.py "$(INT8_MODELS)/MiniMax-H3/Ref2VA/text_encoder" "$(H3_INT8)/Ref2VA/text_encoder" --quantize "*.language_model.layers.*"
	for c in video_vae audio_vae tokenizer processor model_index.json; do cp -cR "$(INT8_MODELS)/MiniMax-H3/Ref2VA/$$c" "$(H3_INT8)/Ref2VA/"; done
	cp -c "$(INT8_MODELS)/MiniMax-H3/model_index.json" "$(H3_INT8)/"; cp -c "$(INT8_MODELS)/MiniMax-H3/FL2VA/model_index.json" "$(H3_INT8)/FL2VA/"
	for c in text_encoder tokenizer video_vae audio_vae processor; do ln -sfn "../Ref2VA/$$c" "$(H3_INT8)/FL2VA/$$c"; done
	$(UV) run --extra torch python tools/int8_export.py "$(INT8_MODELS)/MiniMax-H3-Image/transformer_diffusers" "$(H3I_INT8)/transformer_diffusers" --quantize "*blocks.*"
	for c in LICENSE model_index.json modular_model_index.json processor scheduler tokenizer vae_diffusers; do cp -R "$(INT8_MODELS)/MiniMax-H3-Image/$$c" "$(H3I_INT8)/"; done
	ln -sfn "$(H3_INT8)/Ref2VA/text_encoder" "$(H3I_INT8)/text_encoder"

# plan 77 W8: Ideogram 4.6's dev-int8 folder from dev: transformer and text encoder through tools/int8_export.py (the
# torch loader's quantizer: the same bytes dev quantizes at load), the VAE, tokenizer, configs and licence cloned (APFS
# cp -c: no extra space, and it outlives the bf16 folder). The magic prompt add-on stays in dev's folder (dev-int8
# shares it). 19 GB written in ~15 s (35 GB bf16); the bf16 folder stays.
IG_INT8 := $(INT8_MODELS)/Ideogram-4.6-dev-int8
ideogram-int8:
	$(UV) run --extra torch python tools/int8_export.py "$(INT8_MODELS)/Ideogram-4.6-dev/transformer" "$(IG_INT8)/transformer" --quantize "layers.*"
	$(UV) run --extra torch python tools/int8_export.py "$(INT8_MODELS)/Ideogram-4.6-dev/text_encoder" "$(IG_INT8)/text_encoder" --quantize "language_model.layers.*"
	for c in vae tokenizer scheduler model_index.json model_licenses; do cp -cR "$(INT8_MODELS)/Ideogram-4.6-dev/$$c" "$(IG_INT8)/"; done

# plan 72: LTX-2.5's int8 files beside the bf16 ones (tools/mlx_int8_export.py: the MLX loader's own quantize, so a
# load holds the same bytes): the distilled and dev transformers and the Gemma text encoder, ~55 GB written; the bf16
# files stay. A file already there is skipped.
LTX_DIR := $(INT8_MODELS)/ltx-2.5
LTX_INT8 := transformer:diffusion_models/ltx-2.5-22b-distilled-transformer transformer:diffusion_models/ltx-2.5-22b-dev-transformer \
	text_encoder:text_encoders/gemma4-12b-with-proj-ltx-2.5
ltx-int8:
	for x in $(LTX_INT8); do c=$${x%%:*}; f="$(LTX_DIR)/$${x#*:}"; [ -e "$$f-int8.safetensors" ] || \
		$(UV) run --project envs/mlx python tools/mlx_int8_export.py ltx $$c "$$f-bf16.safetensors" "$$f-int8.safetensors" || exit 1; done

# the env native's zonos3-server (packs/zonos3): the pinned ZONOS3 ggml server in vendor/zonos3 (VERSION), CMake +
# Apple clang + cargo (the textnorm library), static, Metal library embedded, offline (no crates.io, no git fetch);
# about 2 min from clean (cargo's fat LTO is most of it). Out: vendor/zonos3/build/zonos3-server. macOS (Linux + CUDA: zonos3-cuda).
ZONOS3_BUILD := vendor/zonos3/build
zonos3:
	cmake -S vendor/zonos3/servers/ggml -B $(ZONOS3_BUILD) -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
		-DBUILD_TESTING=OFF -DGGML_METAL_EMBED_LIBRARY=ON -DGGML_CCACHE=OFF
	CARGO_NET_OFFLINE=true cmake --build $(ZONOS3_BUILD) -j8 --target zonos3-server

# the same server for Linux + NVIDIA (M9; Dockerfile.cuda's zonos3 stage runs it): nvcc from CUDA 12.8 or later for
# sm_120 (RTX PRO 6000), ggml-cuda for 120a-real only, no Metal, no OpenMP (as the Mac build); cudart and cuBLAS are
# linked shared and found in lib/ beside the binary (the release job and the Dockerfile copy them there) through the
# RUNPATH $ORIGIN/lib. ZONOS3_CUDA_ARCHS: the release job builds several (alpha.6 row 2). libstdc++ and libgcc are
# linked static so the binary needs only glibc (2.39: Ubuntu 24.04) of the host; ponytail: unbuilt with them so far.
ZONOS3_CUDA_ARCHS ?= 120a-real
ZONOS3_CUDA_LDFLAGS ?= -static-libstdc++ -static-libgcc
zonos3-cuda:
	cmake -S vendor/zonos3/servers/ggml -B $(ZONOS3_BUILD) -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
		-DBUILD_TESTING=OFF -DGGML_CCACHE=OFF -DGGML_OPENMP=OFF -DGGML_CUDA=ON \
		'-DCMAKE_CUDA_ARCHITECTURES=$(ZONOS3_CUDA_ARCHS)' '-DCMAKE_BUILD_RPATH=$$ORIGIN/lib' \
		'-DCMAKE_EXE_LINKER_FLAGS=$(ZONOS3_CUDA_LDFLAGS)'
	CARGO_NET_OFFLINE=true cmake --build $(ZONOS3_BUILD) -j$$(nproc) --target zonos3-server

# the prebuilt Linux x86_64 CUDA 13 server of this checkout's release (the release job zonos3-cuda), checked against
# that release's SHA256SUMS, unpacked into vendor/zonos3/build (zonos3-server, lib/ with cudart and cuBLAS, licences).
# The release is the nearest tag (ponytail: a checkout past it whose vendor/zonos3 changed gets the older server;
# ZONOS3_RELEASE names another); ZONOS3_URL another place (the tests: a file:// folder). make runners-nvidia runs it.
ZONOS3_RELEASE ?= $(shell git describe --tags --abbrev=0 2>/dev/null)
ZONOS3_URL ?= https://github.com/janishar/helmstudio/releases/download/$(ZONOS3_RELEASE)
ZONOS3_TAR = zonos3-server-$(ZONOS3_RELEASE:v%=%)-linux-x86_64-cuda13.tar.gz
SHA256 ?= $(shell command -v sha256sum >/dev/null && echo sha256sum || echo 'shasum -a 256')
zonos3-get:
	@d=$(ZONOS3_BUILD)/.get; mkdir -p $$d; rm -f $$d/$(ZONOS3_TAR) $$d/SHA256SUMS; \
	echo "fetching $(ZONOS3_TAR) from $(ZONOS3_URL)"; \
	if ! curl -fsSL -o $$d/$(ZONOS3_TAR) "$(ZONOS3_URL)/$(ZONOS3_TAR)" || \
	  ! curl -fsSL -o $$d/SHA256SUMS "$(ZONOS3_URL)/SHA256SUMS"; then \
	  echo "no prebuilt zonos3-server for '$(ZONOS3_RELEASE)' (a dev checkout?): make -C runner_service zonos3-cuda (nvcc 12.8+)"; \
	  exit 1; fi; \
	(cd $$d && grep " $(ZONOS3_TAR)$$" SHA256SUMS | $(SHA256) -c - >/dev/null 2>&1) || \
	  { echo "$(ZONOS3_TAR) does not match the release's SHA256SUMS: refused"; rm -f $$d/$(ZONOS3_TAR); exit 1; }; \
	tar -xzf $$d/$(ZONOS3_TAR) -C $(ZONOS3_BUILD) && rm -f $$d/$(ZONOS3_TAR) $$d/SHA256SUMS && \
	echo "zonos3-server $(ZONOS3_RELEASE) in $(ZONOS3_BUILD)"

# the revoice pack (packs/revoice, plan 47): its models' packages are the runner's revoice extra (synced with the torch
# one); this fetches Seed-VC's pinned source into the runner's cache, checked by SHA-256 (GPL-3.0: only the child puts
# it on sys.path; never in the repo, never imported by the runner). About 54 MB; the weights are the pack's components.
# The runner fetches it on the first Revoice when it is missing (packs/revoice/native.py setup()).
# REVOICE_HOME (default RUNNER_CACHE/revoice) moves it.
revoice:
	$(UV) run --extra torch --extra revoice --extra seedvr2 --extra yue2 python -m packs.revoice.native

# the seedvr2 pack (packs/seedvr2, plan 48): ComfyUI's few extra packages are the runner's seedvr2 extra; this only
# fetches ComfyUI v0.46.4's pinned commit by git (the owner's fork, then upstream; GPL-3.0: only the child puts it on
# sys.path, never in the repo, never imported by the runner) into the runner's cache. The runner fetches it on the first
# Upscale when it is missing (packs/seedvr2/native.py setup()). SEEDVR2_HOME (default RUNNER_CACHE/seedvr2) moves it.
seedvr2:
	$(UV) run --extra torch --extra revoice --extra seedvr2 --extra yue2 python -m packs.seedvr2.native

image:
	docker build -t helmstudio/runner:dev .

# the torch runner for Linux + NVIDIA (deploy/gpu-host/): linux/amd64, torch's CUDA 13 wheels from uv.lock (several GB)
image-cuda:
	docker build --platform linux/amd64 -f Dockerfile.cuda --target runtime -t helmstudio/runner-cuda:dev .

# the code pack (packs/code, plan 59): Playwright's chromium-headless-shell for its pinned version (build 1248) into the
# runner's cache, PLAYWRIGHT_BROWSERS_PATH (default RUNNER_CACHE/playwright); the runner fetches it on the first code
# render when it is missing (packs/code/code.py setup())
code-render:
	$(UV) run --project envs/code python -m packs.code.code
