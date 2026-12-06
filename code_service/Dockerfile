# code_service (plan 59 phase 2): two images from one folder. Target `service` (helmstudio/code): the service process,
# its venv and its code only; it holds the secrets and runs no AI code. Target `exec` (helmstudio/code-exec): the
# agent, Playwright's headless shell (SwiftShader stills) and the AI's tool set in /opt/tools (Python with numpy,
# pandas, pillow, shapely, scipy, fonttools; Node with esbuild and three.js; ffmpeg), the job users job0..job7.
# Debian slim, not Alpine: Playwright's Chromium needs glibc. Pins: docs/plan/14-dependencies.md.
FROM python:3.14.10-slim-trixie AS uv
RUN pip install --no-cache-dir uv==0.13.8
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never

FROM uv AS build
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv UV_PROJECT_ENVIRONMENT=/app/.venv uv sync --frozen --no-dev --no-install-project

FROM node:26.13.1-trixie-slim AS node-tools
WORKDIR /opt/tools
COPY tools/package.json tools/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund \
 && node_modules/.bin/esbuild node_modules/three/build/three.module.js --bundle --minify --format=esm \
      --outfile=/opt/three/three.module.min.js

FROM python:3.14.10-slim-trixie AS service
WORKDIR /app
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1
RUN groupadd --system --gid 10001 code && useradd --system --uid 10001 --gid 10001 -M -s /usr/sbin/nologin code
COPY --from=build /app/.venv /app/.venv
COPY --from=node-tools /opt/three /app/three
COPY gen gen
COPY config.py store.py files.py ops.py agent_client.py main.py s3_proxy.py ./
USER code
CMD ["python", "main.py"]

FROM uv AS exec-build
COPY exec/pyproject.toml exec/uv.lock /opt/agent/
RUN --mount=type=cache,target=/root/.cache/uv cd /opt/agent && UV_PROJECT_ENVIRONMENT=/opt/agent/.venv \
    uv sync --frozen --no-dev --no-install-project
COPY tools/pyproject.toml tools/uv.lock /opt/tools/
RUN --mount=type=cache,target=/root/.cache/uv cd /opt/tools && UV_PROJECT_ENVIRONMENT=/opt/tools/venv \
    uv sync --frozen --no-dev --no-install-project

FROM python:3.14.10-slim-trixie AS exec
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright PYTHONUNBUFFERED=1
COPY --from=exec-build /opt/agent/.venv /opt/agent/.venv
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg=7:7.1.6-0+deb13u1 \
 && /opt/agent/.venv/bin/python -m playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* \
 && command -v setpriv prlimit taskset choom >/dev/null
COPY --from=exec-build /opt/tools/venv /opt/tools/venv
COPY --from=node-tools /usr/local/bin/node /opt/tools/node/bin/node
COPY --from=node-tools /opt/tools/node_modules /opt/tools/node_modules
RUN mkdir -p /opt/tools/bin && ln -s /opt/tools/node/bin/node /opt/tools/bin/node \
 && ln -s /opt/tools/venv/bin/python /opt/tools/bin/python && ln -s /opt/tools/node_modules/.bin/esbuild /opt/tools/bin/esbuild \
 && groupadd --gid 10001 code && useradd --uid 10001 --gid 10001 -M -s /usr/sbin/nologin code \
 && for n in 0 1 2 3 4 5 6 7; do id=$((20000 + n)); groupadd --gid $id job$n \
      && useradd --uid $id --gid $id -M -d /nonexistent -s /usr/sbin/nologin job$n; done
COPY exec/agent.py exec/page.py /opt/agent/
CMD ["/opt/agent/.venv/bin/python", "/opt/agent/agent.py"]

# the sandbox tests (make docker, tests/docker): the service image plus pytest, run as uid code beside code-exec
FROM uv AS tests-build
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv UV_PROJECT_ENVIRONMENT=/app/.venv uv sync --frozen --no-install-project

FROM service AS tests
COPY --from=tests-build /app/.venv /app/.venv
COPY pyproject.toml ./
COPY exec exec
COPY tests tests
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests/docker"]
