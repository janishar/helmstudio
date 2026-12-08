"""check and stills for the code workspace (plan 59 phase 2), run by the agent as the job's user in its folder, in
code-exec (no network). Chromium (Playwright's headless shell, SwiftShader) loads the page from the folder only: every
request is answered from it on the made-up origin https://bundle.helm/, everything else is aborted, WebSockets and
service workers refused, a dead proxy and DNS to nothing behind that, WebRTC off twice (the render's locks: Code
shots). Prints one JSON line: check {errors, dur, ready_s, cold, texts}; stills {stills: [{t, path}], errors}; events
(plan 59 phase 6, at pack) {events: [{t, type}], errors}: window.EV as the page gives it, kept inside DUR, in order."""

import asyncio
import base64
import hashlib
import json
import mimetypes
import re
import sys
import time
from pathlib import Path

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import async_playwright

ORIGIN = "https://bundle.helm/"
READY_S, FRAME_S = 20, 10
PREVIEW = 768  # a small still's long side
FLAGS = [
    "--proxy-server=127.0.0.1:9",
    "--proxy-bypass-list=<-loopback>",
    "--host-resolver-rules=MAP * ~NOTFOUND",
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--disable-partial-raster",  # as the render (runner_service packs/code/code.py)
    "--js-flags=--max-old-space-size=1536",
    "--disable-background-networking",
    "--no-pings",
    "--disable-dev-shm-usage",
]
NO_RTC = "delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; delete window.RTCDataChannel;"
MAX_PIXELS = 3840 * 2160  # API 1.138: any even size, 320 to 3840 a side (contracts/code/manifest.schema.json)
SITE = Path.cwd().resolve()


FRAME = re.compile(r"inputs/([a-z][a-z0-9_]{0,31})/(\d{1,6})\.jpg")
CUE = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
MAX_EVENTS = 2000
VIDEO = (".mp4", ".mov", ".webm", ".mkv")


async def frame(name: str, n: int) -> bytes | None:
    """A video input's frame n at the shot's fps (inputs/<name>/<n>.jpg), cut from inputs/<name>.<ext> by ffmpeg."""
    src = next((SITE / "inputs" / f"{name}{e}" for e in VIDEO if (SITE / "inputs" / f"{name}{e}").is_file()), None)
    if src is None or src.is_symlink():
        return None
    w, _ = size()
    fps = helm_value("fps", 24)
    p = await asyncio.create_subprocess_exec(
        "/usr/bin/ffmpeg", "-nostdin", "-v", "error", "-ss", f"{n / fps:.4f}", "-i", str(src), "-frames:v", "1",
        "-vf", f"scale='min({w},iw)':-2", "-q:v", "3", "-f", "image2pipe", "-vcodec", "mjpeg", "-",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )  # fmt: skip
    out, _ = await asyncio.wait_for(p.communicate(), FRAME_S)
    return out or None


async def serve(route) -> None:
    url = route.request.url
    if not url.startswith(ORIGIN):
        return await route.abort()
    rel = url[len(ORIGIN) :].split("?")[0].split("#")[0] or "index.html"
    f = (SITE / rel).resolve()
    if (m := FRAME.fullmatch(rel)) and not f.is_file():
        body = await frame(m[1], int(m[2]))
        return await route.fulfill(status=200 if body else 404, body=body or b"", content_type="image/jpeg")
    if not f.is_relative_to(SITE) or not f.is_file() or any(p.startswith(".") for p in f.relative_to(SITE).parts):
        return await route.fulfill(status=404, body="")
    await route.fulfill(
        status=200, body=f.read_bytes(), content_type=mimetypes.guess_type(f.name)[0] or "application/octet-stream"
    )


async def refuse(ws) -> None:
    await ws.close()


def helm_value(key: str, default):
    try:
        return json.loads((SITE / "helm.json").read_text()).get(key, default)
    except OSError, ValueError, AttributeError:
        return default


def size() -> tuple[int, int]:
    try:
        helm = json.loads((SITE / "helm.json").read_text())
        w, h = helm["width"], helm["height"]
        if all(type(v) is int and 320 <= v <= 3840 and v % 2 == 0 for v in (w, h)) and w * h <= MAX_PIXELS:
            return w, h
    except OSError, ValueError, KeyError, TypeError:
        pass
    return 1920, 1080


def first(errors: list[str]) -> str:
    return errors[0][:300]


async def draw(page, t: float) -> None:
    await asyncio.wait_for(page.evaluate("async t => { await window.render(t); }", t), FRAME_S)


async def main(req: dict) -> dict:
    w, h = size()
    errors: list[str] = []
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=FLAGS)  # no user namespaces here: Playwright's --no-sandbox
        context = await browser.new_context(
            viewport={"width": w, "height": h}, device_scale_factor=1, service_workers="block"
        )
        await context.add_init_script(NO_RTC)
        await context.route("**/*", serve)
        await context.route_web_socket("**/*", refuse)
        page = await context.new_page()
        page.on("pageerror", lambda e: errors.append(str(e).splitlines()[0] if str(e) else "error"))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text.splitlines()[0] if m.text else "error"))
        start = time.monotonic()
        try:
            await page.goto(ORIGIN + "index.html", timeout=READY_S * 1000)
            await page.wait_for_function("window.READY === true", timeout=READY_S * 1000)
        except PlaywrightError:
            msg = f"Page error: {first(errors)}" if errors else f"Page not ready in {READY_S} s"
            return {
                "check": {"errors": [msg], "dur": None, "ready_s": None, "cold": False, "texts": []},
                "events": {"events": [], "errors": [msg]},
            }.get(req["mode"], {"stills": [], "errors": [msg]})
        ready_s = round(time.monotonic() - start, 3)
        dur = await page.evaluate(
            "typeof window.render === 'function' && typeof window.DUR === 'number' ? window.DUR : null"
        )
        if dur is None:
            errors.append("Page error: no render(t) or DUR")
        if req["mode"] == "events":
            raw = await page.evaluate("Array.isArray(window.EV) ? window.EV.slice(0, 20000) : []")
            return {"events": cues(raw, dur), "errors": errors[:20]}
        times = [t for t in req["times"] if isinstance(t, (int, float)) and t >= 0][:12]
        if req["mode"] == "stills":
            out = Path(".helm/stills")
            out.mkdir(parents=True, exist_ok=True)
            cdp = await context.new_cdp_session(page) if req.get("previews") else None
            stills = []
            for i, t in enumerate(times if dur is not None else []):
                try:
                    await draw(page, min(t, dur))
                    path = out / f"{req['round']}-{i}.jpg"
                    path.write_bytes(await page.screenshot(type="jpeg", quality=85))
                    if req.get("previews"):  # small, for a writer that sees: the same picture scaled by Chromium
                        shot = await cdp.send("Page.captureScreenshot", {"format": "jpeg", "quality": 70, "clip": {
                            "x": 0, "y": 0, "width": w, "height": h, "scale": PREVIEW / max(w, h)}})  # fmt: skip
                        (out / f"{req['round']}-{i}-s.jpg").write_bytes(base64.b64decode(shot["data"]))
                    stills.append({"t": t, "path": str(path)})
                except TimeoutError:
                    errors.append(f"Too slow: {FRAME_S} s on one frame (t {t})")
                except PlaywrightError as e:
                    errors.append(f"Page error: {first(errors) if errors else str(e).splitlines()[0][:200]}")
                    break
            return {"stills": stills, "errors": errors[:20]}
        cold, texts = True, []
        if dur is not None:
            times = times or [0, dur * 0.1, dur * 0.5, dur * 0.9]
            seen = {}
            try:
                for t in times + times[::-1]:  # in order, then back: render(t) keeps no state between frames
                    await draw(page, min(t, dur))
                    digest = hashlib.sha256(await page.screenshot(type="png")).hexdigest()
                    cold = cold and seen.setdefault(t, digest) == digest
                texts = await short_texts(page, dur)
            except TimeoutError:
                errors.append(f"Too slow: {FRAME_S} s on one frame")
            except PlaywrightError as e:
                errors.append(f"Page error: {first(errors) if errors else str(e).splitlines()[0][:200]}")
        return {"errors": errors[:20], "dur": dur, "ready_s": ready_s, "cold": cold, "texts": texts[:50]}


def cues(raw: list, dur: float | None) -> list[dict]:
    """window.EV kept to the manifest's shape: {t, type} with t a number inside DUR and a cue name, in time order, at
    most MAX_EVENTS (the rest dropped)."""
    out = []
    for x in raw if dur is not None else []:
        t, kind = (x.get("t"), x.get("type")) if isinstance(x, dict) else (None, None)
        if (
            isinstance(t, (int, float))
            and not isinstance(t, bool)
            and 0 <= t <= dur
            and isinstance(kind, str)
            and CUE.match(kind)
        ):
            out.append({"t": round(float(t), 4), "type": kind})
    return sorted(out, key=lambda e: e["t"])[:MAX_EVENTS]


async def short_texts(page, dur: float) -> list[str]:
    """Texts window.TEXTS(t) shows for less than their reading time (1 s, or a word every 0.3 s), sampled over DUR.
    ponytail: at most 2000 samples, so a 20 min shot is read every 0.6 s."""
    if not await page.evaluate("typeof window.TEXTS === 'function'"):
        return []
    step = max(0.25, dur / 2000)
    seen = await page.evaluate(
        """([dur, step]) => {
        const runs = {};
        for (let t = 0; t <= dur; t += step) {
            for (const x of (window.TEXTS(t) || [])) {
                const s = String(x && x.text !== undefined ? x.text : x).trim();
                if (!s) continue;
                const r = runs[s] || (runs[s] = {from: t, to: t, best: 0});
                if (t - r.to > step * 1.5) r.from = t;
                r.to = t; r.best = Math.max(r.best, r.to - r.from + step);
            }
        }
        return Object.entries(runs).map(([s, r]) => [s, r.best, r.to >= dur - step]);
    }""",
        [dur, step],
    )
    out = []
    for s, shown, at_end in seen:
        need = max(1.0, 0.3 * len(s.split()))
        if shown < need and not at_end:
            out.append(f"{s[:80]} on screen {shown:.1f} s, needs {need:.1f} s")
    return out


if __name__ == "__main__":
    print(json.dumps(asyncio.run(main(json.loads(sys.argv[1])))), flush=True)
