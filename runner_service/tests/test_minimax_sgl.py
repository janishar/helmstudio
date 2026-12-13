"""The minimax_h3 base-fp8 variant (SGLang on CUDA, packs/minimax_h3/sgl.py) without a GPU: SGLang's canvas and length
rules, the request a run's inputs map to, and generate against a fake `sglang serve` (a script that serves the
/v1/videos API on its --port): argv, progress, the MP4, refusals, a failed job and cancel; the server kept between
runs (one per partition, DiT and LoRA), restarted when it died or hangs, stopped on unload."""

import json
import os
import shutil
import signal
import sys
from pathlib import Path

import pytest
from PIL import Image

from core import child, media, models, pack
from core.graph import Cancelled, RunError
from core.residency import Residency
from packs.minimax_h3 import native, sgl

FAKE = """#!{python}
import json, os, subprocess, sys, tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
a = sys.argv[1:]
port, mode, log = int(a[a.index("--port") + 1]), os.environ.get("SGLANG_FAKE_MODE", "ok"), os.environ["SGLANG_FAKE_LOG"]
polls = []
class H(BaseHTTPRequestHandler):
    def log_message(self, *x): pass
    def reply(self, code, body, kind="application/json"):
        self.send_response(code); self.send_header("Content-Type", kind); self.end_headers()
        self.wfile.write(body if isinstance(body, bytes) else json.dumps(body).encode())
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        json.dump({{"argv": a, "cwd": os.getcwd(), "env": sorted(os.environ), "body": body}}, open(log, "w"))
        polls.clear()
        if mode == "refuse":
            return self.reply(400, {{"detail": "conditions[0].uri: no such file"}})
        self.reply(200, {{"id": "job1", "status": "queued", "progress": 0}})
    def do_GET(self):
        if self.path.endswith("/content"):
            out = os.path.join(tempfile.mkdtemp(), "o.mp4")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=256x256:r=24:d=1", "-f", "lavfi",
                            "-i", "sine=sample_rate=32000:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                            "-movflags", "+faststart", out], check=True)
            return self.reply(200, open(out, "rb").read(), "video/mp4")
        polls.append(1)
        if mode == "fail":
            return self.reply(200, {{"id": "job1", "status": "failed", "error": {{"message": "CUDA out of memory"}}}})
        if mode == "hang" or len(polls) < 3:
            return self.reply(200, {{"id": "job1", "status": "in_progress", "progress": 40 * len(polls)}})
        self.reply(200, {{"id": "job1", "status": "completed", "progress": 100}})
s = HTTPServer(("127.0.0.1", port), H)
sys.stderr.write("[2026-11-21] INFO:     Uvicorn running on \\x1b[1mhttp://127.0.0.1:%d\\x1b[0m (Press CTRL+C to quit)\\n" % port)
sys.stderr.flush()
s.serve_forever()
"""


def test_the_canvas_and_length_sglang_can_make():
    assert sgl.target("t2va", 864, 480, 124) == {
        "short_edge": 480,
        "aspect_ratio": "16:9",
        "duration_seconds": 124 / 24,
    }
    assert sgl.target("ref2va", 1344, 768, 345)["aspect_ratio"] == "16:9"  # area-capped: still exact
    assert sgl.target("t2va", 512, 512, 107)["aspect_ratio"] == "1:1"
    assert sgl.target("t2va", 480, 864, 107)["aspect_ratio"] == "9:16"
    assert sgl.target("fl2va", 800, 480, 107)["aspect_ratio"] == "5:3"  # keyframes: any W:H
    with pytest.raises(ValueError, match="only at 21:9, 16:9"):
        sgl.target("t2va", 800, 480, 107)
    for frames in (22, 90):  # SGLang: 4 to 15 s
        with pytest.raises(ValueError, match="makes 107 to 345 frames"):
            sgl.target("t2va", 864, 480, frames)
    assert sgl.target("t2va", 864, 480, 362)["duration_seconds"] == 345 / 24  # a long block's 362: clamped to 345


def test_a_runs_inputs_map_onto_the_canonical_request():
    p = lambda n: Path(f"/tmp/{n}")
    t2v = sgl.request("a fox", 7, 6, {"width": 864, "height": 480}, 124, None, None, [], [], [])
    assert t2v == {"prompt": "a fox", "task": "t2va", "conditions": [], "seed": 7, "num_inference_steps": 6,
                   "target": {"short_edge": 480, "aspect_ratio": "16:9", "duration_seconds": 124 / 24}}  # fmt: skip
    fl = sgl.request("x", 1, 2, {"width": 800, "height": 480}, 107, p("f.png"), p("l.png"), [], [], [])
    assert fl["task"] == "fl2va" and fl["conditions"] == [
        {"type": "image", "role": "keyframe", "uri": "/tmp/f.png", "frame_index": 0},
        {"type": "image", "role": "keyframe", "uri": "/tmp/l.png", "frame_index": -1},
    ]
    last = sgl.request("x", 1, 2, {"width": 864, "height": 480}, 107, None, p("l.png"), [], [], [])
    assert [c["frame_index"] for c in last["conditions"]] == [-1]
    ref = sgl.request("<Picture 1> <Audio 1> <Video 1>", 1, 2, {"width": 864, "height": 480}, 107, None, None,
                      [p("a.png"), p("b.png")], [p("s.wav")], [p("v.mkv")])  # fmt: skip
    assert ref["task"] == "ref2va"
    assert [(c["type"], c["role"], c["uri"]) for c in ref["conditions"]] == [
        ("image", "reference", "/tmp/a.png"),
        ("image", "reference", "/tmp/b.png"),
        ("audio", "reference", "/tmp/s.wav"),
        ("video", "reference", "/tmp/v.mkv"),
    ]


def test_quality_and_the_shifts_are_sent_only_when_changed():
    """API 1.37 (plan 20 24.3 A5): a default run's body is unchanged; exact and changed shifts are added."""
    args = ("a fox", 7, 20, {"width": 864, "height": 480}, 124, None, None, [], [], [])
    base = sgl.request(*args)
    assert sgl.request(*args, quality="lossless", flow_shift=12, audio_flow_shift=3) == base
    assert "quality" not in base and "flow_shift" not in base and "audio_flow_shift" not in base
    got = sgl.request(*args, quality="exact", flow_shift=8.0, audio_flow_shift=3.0)
    assert got == base | {"quality": "exact", "flow_shift": 8.0}
    assert sgl.request(*args, audio_flow_shift=4.5) == base | {"audio_flow_shift": 4.5}


def test_fp8_is_published_on_cuda_only_and_ignores_the_mac_speed_params(monkeypatch):
    (p,) = [p for p, _ in pack.for_env("native") if p.spec["id"] == "minimax-h3"]
    monkeypatch.setattr(models, "device", lambda p: "cuda")
    assert models.runs_here(p, "base-fp8") and not models.runs_here(p, "base")
    monkeypatch.setattr(models, "device", lambda p: "mps")
    assert models.runs_here(p, "base") and not models.runs_here(p, "base-fp8")

    class M:
        variant = "base-fp8"

    # API 1.37: speed is gone; Base fp8 hides layers / reuse / render (`when`) and its run ignores them
    fast = {"layers": 40, "reuse": 3, "token_reduction": True, "render": "62.5%"}
    assert native.check_generate(fast, {"prompt"}, {"model": M()}) is None


@pytest.fixture
def fake(tmp_path, monkeypatch):
    if not (media.FFMPEG and shutil.which("ffmpeg")):
        pytest.skip("no ffmpeg")
    exe, log = tmp_path / "bin" / "sglang", tmp_path / "log.json"
    exe.parent.mkdir()
    exe.write_text(FAKE.format(python=sys.executable))
    exe.chmod(0o755)
    monkeypatch.setattr(sgl, "SGLANG", exe)
    monkeypatch.setattr(sgl, "POLL", 0.05)
    monkeypatch.setenv("SGLANG_FAKE_LOG", str(log))
    monkeypatch.setenv("NATS_URL", "nats://runner:secret@nats:4222")
    folder = tmp_path / "MiniMax-H3-FP8"
    for part in sgl.PARTS.values():
        (folder / part).mkdir(parents=True)
        (folder / part / "model_index.json").write_text("{}")

    class Model:
        variant = "base-fp8"

        def folder(self, component=None):
            return folder

        def files(self, component):
            return [folder / f"{component}.safetensors"]

    class Ctx:
        node, seen, cancel_after, residency = "generate", [], None, Residency(1000)

        def check(self):
            self.pid = child.LIVE["pid"] or getattr(self, "pid", None)
            if self.cancel_after is not None and len(self.seen) >= self.cancel_after:
                raise Cancelled()

        def progress(self, step, of, phase=None, phase_id=None):
            assert 1 <= step <= of
            self.seen.append((step, of, phase, phase_id))

    inputs = {"model": Model(), "prompt": "a fox", "seed": 2**53 - 1, "canvas": {"width": 864, "height": 480},
              "duration": {"frames": 107, "fps": 24}, "first": Image.new("RGB", (64, 64), (255, 0, 0))}  # fmt: skip
    # Mac-only speed values a run on Base fp8 ignores (on Base: token reduction at 40 layers and reuse 3 is refused)
    params = {"steps": 4, "layers": 40, "reuse": 3, "token_reduction": True, "render": "75%", "refs": [],
              "quality": "exact", "flow_shift": 8.0, "audio_flow_shift": 3}  # fmt: skip
    ctx = Ctx()
    yield ctx, inputs, params, log, folder
    ctx.residency.unload()  # the runner's shutdown: every kept server stops
    assert child.LIVE["pid"] is None


def servers(res: Residency) -> dict:
    """The kept servers: residency key → pid."""
    return {k: e[1].proc.proc.pid for k, e in res.entries.items() if isinstance(e[1], sgl.Server)}


def gone(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def test_generate_serves_the_partition_and_returns_its_video(fake, monkeypatch):
    ctx, inputs, params, log, folder = fake
    v = native.generate(ctx, params, inputs)["video"]
    run = json.loads(log.read_text())
    a = run["argv"]
    assert a[:9] == [
        "serve",
        "--backend",
        "sglang",
        "--pipeline-class-name",
        "MiniMaxH3Pipeline",
        "--model-path",
        str(folder.resolve()),
        "--model-variant",
        "fl2va",
    ]
    assert a[a.index("--component-weights-paths.transformer") + 1] == str(
        (folder / "transformer_fl2va.safetensors").resolve()
    )
    assert a[a.index("--component-weights-paths.text_encoder") + 1].endswith("text_encoder.safetensors")
    assert a[a.index("--layerwise-offload-components") + 1] == "text_encoder"
    assert "text_encoder=torch_sdpa" in a and a[a.index("--host") + 1] == "127.0.0.1"
    assert "SGLANG_FAKE_LOG" in run["env"] and "NATS_URL" not in run["env"]
    b = run["body"]
    assert (b["task"], b["seed"], b["num_inference_steps"]) == ("fl2va", 2**53 - 1, 4)
    assert (b["quality"], b["flow_shift"]) == (
        "exact",
        8.0,
    ) and "audio_flow_shift" not in b  # API 1.37
    assert b["target"] == {
        "short_edge": 480,
        "aspect_ratio": "9:5",
        "duration_seconds": 107 / 24,
    }  # keyframes: exact W:H
    (key,) = b["conditions"]
    assert key["frame_index"] == 0 and key["uri"].endswith(".png") and key["uri"].startswith("/")
    assert not Path(key["uri"]).exists()  # the per-run folder went
    assert v["mp4"][4:8] == b"ftyp" and v["has_audio"] and v["poster"].size == (256, 256)
    # SGLang's 40 % and 80 % of 4 steps: steps 2 and 4
    assert ctx.seen == [(1, 1, "starting sglang", "encode"), (2, 4, "sampling", "sample"), (4, 4, "sampling", "sample")]
    assert list(servers(ctx.residency)) == [("minimax-h3", "base-fp8", "transformer_fl2va", "fp8")]
    # references: the Ref2VA server
    refs = params | {"refs": [{"image": Image.new("RGB", (8, 8))}]}
    native.generate(ctx, refs, {k: x for k, x in inputs.items() if k != "first"})
    run = json.loads(log.read_text())
    assert run["argv"][8] == "ref2va" and run["body"]["task"] == "ref2va"
    assert list(servers(ctx.residency)) == [("minimax-h3", "base-fp8", "transformer_ref2va", "fp8")]  # fl2va's went
    assert run["argv"][run["argv"].index("--component-weights-paths.transformer") + 1].endswith(
        "transformer_ref2va.safetensors"
    )


def test_generate_refusals_failures_and_cancel(fake, monkeypatch):
    ctx, inputs, params, log, folder = fake
    with pytest.raises(RunError, match="^generate: the Base fp8 variant makes 107 to 345 frames"):
        native.generate(ctx, params, inputs | {"duration": {"frames": 22, "fps": 24}})
    assert not log.exists()  # refused before the server starts
    monkeypatch.setenv("SGLANG_FAKE_MODE", "refuse")
    with pytest.raises(RunError, match="^generate: SGLang refused the request \\(400\\): conditions"):
        native.generate(ctx, params, inputs)
    monkeypatch.setenv("SGLANG_FAKE_MODE", "fail")
    with pytest.raises(RunError, match="^generate: SGLang failed: CUDA out of memory$"):
        native.generate(ctx, params, inputs)
    monkeypatch.setenv("SGLANG_FAKE_MODE", "hang")
    ctx.cancel_after = 3  # starting + two progress updates
    with pytest.raises(Cancelled):
        native.generate(ctx, params, inputs)
    assert child.LIVE["pid"] is None
    with pytest.raises(ProcessLookupError):  # the server's process group was killed
        os.kill(ctx.pid, 0)
    monkeypatch.delenv("SGLANG_FAKE_MODE")
    log.unlink()
    (folder / "FL2VA/model_index.json").unlink()  # 2026-12-13: the worker died at start without it
    with pytest.raises(RunError, match="^generate: FL2VA/model_index.json is missing in .*: download Base fp8 again"):
        native.generate(ctx, params, inputs)
    assert not log.exists()  # refused before the server starts
    monkeypatch.setattr(sgl, "SGLANG", Path("/nonexistent/sglang"))
    with pytest.raises(RunError, match="SGLang is not found"):
        native.generate(ctx, params, inputs)


def test_the_server_is_kept_for_the_same_partition_dit_and_lora(fake, monkeypatch, tmp_path):
    """Owner 2026-12-13 "keep sglang loaded between runs": one process for two runs of the same key; a LoRA or
    partition change starts another (the old one stops); unload stops it."""
    ctx, inputs, _, log, _ = fake
    monkeypatch.setattr(sgl, "ready_lora", lambda p: p)
    model, res = inputs["model"], ctx.residency
    body = sgl.request("a fox", 1, 50, {"width": 864, "height": 480}, 124, None, None, [], [], [])
    run = lambda lora=None, b=body: sgl.generate(ctx, model, b, tmp_path / "o.mp4", tmp_path, lora=lora)
    run()
    (first,) = servers(res).values()
    ctx.seen.clear()
    run()
    assert servers(res) == {("minimax-h3", "base-fp8", "transformer_fl2va", "fp8"): first}
    assert ctx.seen == [(20, 50, "sampling", "sample"), (40, 50, "sampling", "sample")]  # no start, step k of 50
    run(lora=tmp_path / "turbo.safetensors")
    (turbo,) = servers(res).values()
    assert turbo != first and gone(first)
    a = json.loads(log.read_text())["argv"]
    assert a[a.index("--lora-path") + 1] == str(tmp_path / "turbo.safetensors")
    run(lora=tmp_path / "turbo.safetensors")
    assert list(servers(res).values()) == [turbo]
    refs = sgl.request(
        "<Picture 1>", 1, 4, {"width": 864, "height": 480}, 124, None, None, [tmp_path / "a.png"], [], []
    )
    run(b=refs)
    (ref,) = servers(res).values()
    assert ref != turbo and gone(turbo)
    folder_ = res.entries[("minimax-h3", "base-fp8", "transformer_ref2va", "fp8")][1].folder
    res.unload()  # After run unload, the idle unload, runner.unload, Unload all, shutdown
    assert not servers(res) and gone(ref) and child.LIVE["pid"] is None and not folder_.exists()


def test_a_dead_or_hung_server_is_started_again(fake, monkeypatch, tmp_path):
    ctx, inputs, *_ = fake
    monkeypatch.setattr(sgl, "HEALTH_S", 0.5)
    body = sgl.request("a fox", 1, 4, {"width": 864, "height": 480}, 124, None, None, [], [], [])
    run = lambda: sgl.generate(ctx, inputs["model"], body, tmp_path / "o.mp4", tmp_path)
    run()
    (first,) = servers(ctx.residency).values()
    os.killpg(first, signal.SIGKILL)
    run()
    (second,) = servers(ctx.residency).values()
    assert second != first
    os.kill(second, signal.SIGSTOP)  # hung: it does not answer
    ctx.seen.clear()
    run()
    (third,) = servers(ctx.residency).values()
    assert third != second and gone(second) and ctx.seen[0] == (1, 1, "starting sglang", "encode")


def test_find_and_child_env(tmp_path):
    """SGLANG_BIN wins, then `sglang` on PATH, then /opt; the child's PATH and CUDA_HOME point into SGLang's venv."""
    exe = tmp_path / "venv/bin/sglang"
    cuda = tmp_path / "venv/lib/python3.12/site-packages/nvidia/cu13"
    (cuda / "bin").mkdir(parents=True)
    exe.parent.mkdir(parents=True)
    exe.write_text("#!/bin/sh\n")
    exe.chmod(0o755)
    assert sgl.find({"SGLANG_BIN": "/x/sglang", "PATH": str(exe.parent)}) == Path("/x/sglang")
    assert sgl.find({"PATH": str(exe.parent)}) == exe
    assert sgl.find({"PATH": str(tmp_path)}) == Path("/opt/sglang/bin/sglang")
    env = sgl.child_env(exe, {"PATH": "/usr/bin"})
    assert env["PATH"].split(os.pathsep) == [str(exe.parent), str(cuda / "bin"), "/usr/bin"]
    assert env["CUDA_HOME"] == str(cuda)


def test_preflight_makes_the_cuda_links_and_refuses_a_long_hostname_or_no_gcc(tmp_path, monkeypatch):
    """alpha.6 row 3: the two cu13 links are made once (a second call changes nothing), an unwritable venv names the
    ln command, a long hostname and a missing gcc fail fast; a missing SGLang is refused before any of it."""
    exe = tmp_path / "venv/bin/sglang"
    cuda = tmp_path / "venv/lib/python3.12/site-packages/nvidia/cu13"
    (cuda / "lib").mkdir(parents=True)
    (cuda / "lib/libcudart.so.13").write_bytes(b"")
    exe.parent.mkdir(parents=True)
    exe.write_text("#!/bin/sh\n")
    monkeypatch.setattr(sgl.socket, "gethostname", lambda: "gpu1")
    monkeypatch.setattr(sgl.shutil, "which", lambda c, path=None: f"/usr/bin/{c}")
    sgl.preflight("generate", exe)
    assert os.readlink(cuda / "lib64") == "lib" and os.readlink(cuda / "lib/libcudart.so") == "libcudart.so.13"
    assert (cuda / "lib64/libcudart.so").resolve() == (cuda / "lib/libcudart.so.13").resolve()
    sgl.preflight("generate", exe)  # already there: a no-op
    (cuda / "lib64").unlink()
    cuda.chmod(0o555)
    try:
        with pytest.raises(RunError, match=f"ln -s lib {cuda / 'lib64'}$"):
            sgl.preflight("generate", exe)
    finally:
        cuda.chmod(0o755)
    monkeypatch.setattr(sgl.socket, "gethostname", lambda: "h" * 64)
    with pytest.raises(RunError, match="hostname 64 characters long .*sudo hostnamectl set-hostname gpu1$"):
        sgl.preflight("generate", exe)
    monkeypatch.setattr(sgl.socket, "gethostname", lambda: "gpu1")
    monkeypatch.setattr(sgl.shutil, "which", lambda c, path=None: None if c == "gcc" else c)
    with pytest.raises(RunError, match=r"\(gcc not found\): sudo apt install build-essential$"):
        sgl.preflight("generate", exe)
    called = []
    monkeypatch.setattr(sgl, "preflight", lambda *a: called.append(a))
    monkeypatch.setattr(sgl, "SGLANG", Path("/nonexistent/sglang"))
    with pytest.raises(RunError, match="SGLang is not found"):
        sgl.generate(type("Ctx", (), {"node": "generate"})(), None, {"task": "t2va"}, tmp_path, tmp_path)
    assert not called
