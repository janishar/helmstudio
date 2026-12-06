"""Every env var in one place. `make dev` loads `.env`; compose passes the same names. X_FILE=<path> (compose
secrets) sets X to that file's contents."""

import os
from pathlib import Path

for _k, _v in list(os.environ.items()):
    if _k.endswith("_FILE") and _v:
        os.environ[_k.removesuffix("_FILE")] = Path(_v).read_text().strip()

# nats://code:<password>@nats:4222: user code may only subscribe code.ws.* and answer (contracts/README.md, NATS)
NATS_URL = os.environ.get("NATS_URL", "nats://localhost:4222")
# the object store, identity `code`: get and put under u/*/code/* only
S3_ENDPOINT = os.environ.get("S3_ENDPOINT", "")
S3_REGION = os.environ.get("S3_REGION", "us-east-1")
S3_BUCKET = os.environ.get("S3_BUCKET", "helmstudio")
S3_ACCESS_KEY_ID = os.environ.get("S3_ACCESS_KEY_ID", "")
S3_SECRET_ACCESS_KEY = os.environ.get("S3_SECRET_ACCESS_KEY", "")
# the work volume shared with code-exec, and the exec agent's socket in it
WORK = Path(os.environ.get("CODE_WORK", "/work"))
AGENT_SOCKET = WORK / ".agent" / "agent.sock"
# style packs: the built-in plugins/, then ~/.helm/plugins (folders and .zip files), both mounted read-only (plan 59)
PLUGINS = [Path(p) for p in os.environ.get("CODE_PLUGINS", "/plugins:/helm-plugins").split(":") if p]
# three.js for 3D styles: the pinned module bundled into one file at image build (Dockerfile), the same in every 3D
# bundle (lib/three.module.min.js)
THREE = os.environ.get("CODE_THREE", "/app/three/three.module.min.js")
THREE_VERSION = "0.187.0"
HEALTH_PORT = int(os.environ.get("HEALTH_PORT", "8085"))
