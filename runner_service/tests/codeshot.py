"""Helpers for the code shot tests (test_code.py, test_code_render.py): a Ctx stand-in over conftest's FakeStore,
bundles made from files, decoded frames."""

import asyncio
import hashlib
import io
import json
import subprocess
import zipfile
from pathlib import Path

from conftest import FakeStore

from core import media
from messaging import schemas

OWNER = "7d1e5c2a-9b3f-4e8d-a1c6-2f4b8e9d0a13"
OTHER = "2b8f0c1d-6e4a-4f9b-8c3d-1a5e7f9b2c64"
RUN = "3c9a7e21-5d4b-4f6a-8b1c-9e2d7f0a4b35"
PAGES = Path(__file__).parent / "code"
PROGRESS = schemas.BASE + "messages/evt.run.progress.schema.json"


class Ctx:
    """What a stage sees of its run: the object store through `_call`, progress recorded and checked against
    evt.run.progress, a cancel point that can be tripped."""

    node = "render"

    def __init__(self, store: FakeStore | None = None, run_id: str = RUN, budget_gb=None) -> None:
        self.store, self.owner, self.run_id, self.budget_gb = store or FakeStore(), OWNER, run_id, budget_gb
        self.events: list[dict] = []
        self.cancel = False

    def _call(self, coro):
        return asyncio.run(coro)

    def check(self) -> None:
        from core.graph import Cancelled

        if self.cancel:
            raise Cancelled

    def progress(self, step, of, phase=None, phase_id=None, **chunks) -> None:
        data = {"seq": len(self.events) + 1, "node": self.node, "step": step, "of": of, "phase": phase,
                "phase_id": phase_id} | {k: v for k, v in chunks.items() if v is not None}  # fmt: skip
        data = {k: v for k, v in data.items() if v is not None}
        msg = {"type": "evt.run.progress", "version": 1, "id": "6f1c2d3e-4b5a-4c7d-8e9f-000000000006",
               "job_id": self.run_id, "owner_id": self.owner, "occurred_at": "2026-12-06T23:00:00Z",
               "trace": {"traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"}, "data": data}  # fmt: skip
        assert schemas.message_errors(msg) == [], schemas.message_errors(msg)
        self.events.append(data)


def manifest(files: dict[str, bytes], **over) -> dict:
    m = {"format": 1, "entry": "index.html", "width": 1280, "height": 720, "fps": 24, "duration_s": 4, "dim": "2d",
         "seed": 7, "style": {"pack": "test", "name": "test", "version": "1.0.0"}, "writer": None, "libs": [],
         "files": [{"path": p, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()} for p, b in files.items()],
         "inputs": [], "options": {}, "options_schema": [], "texts": {}}  # fmt: skip
    return m | over


def bundle(files: dict[str, bytes], m: dict | None = None, extra: dict[str, bytes] | None = None) -> bytes:
    """A zip of the files and their manifest (or `m`), plus `extra` entries the manifest does not list."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("manifest.json", json.dumps(m or manifest(files)))
        for p, b in {**files, **(extra or {})}.items():
            z.writestr(p, b)
    return buf.getvalue()


def page(name: str) -> dict[str, bytes]:
    return {"index.html": (PAGES / name).read_bytes()}


def put_bundle(ctx: Ctx, data: bytes, run_id: str = RUN) -> str:
    key = f"u/{ctx.owner}/code/{run_id}/bundle.zip"
    ctx._call(ctx.store.put(key, data, "application/zip"))
    return key


def params(key: str, **over) -> dict:
    return {"bundle": key, "style": "", "options": {}, "width": 1280, "height": 720, "fps": 24, "frames": 96,
            "music": [], "effects": []} | over  # fmt: skip


def frames(mp4: Path, size: tuple[int, int] = (160, 90)):
    """Every frame of `mp4` decoded to RGB at `size` (numpy, frames × h × w × 3)."""
    import numpy as np

    w, h = size
    raw = subprocess.run([media.FFMPEG, "-v", "error", "-i", str(mp4), "-vf", f"scale={w}:{h}:flags=area", "-f",
                          "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout  # fmt: skip
    return np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)
