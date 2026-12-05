"""Plan 59 phase 0 spike: render a page frame by frame in headless Chromium, in chunks, N workers, ffmpeg per chunk.

Not repo code. One JSON line of numbers on stdout. See ../code-shots-poc.md.
"""
import argparse, asyncio, hashlib, json, mimetypes, os, pathlib, shutil, subprocess, sys, threading, time

import psutil
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).parent
ORIGIN = 'https://bundle.helm/'
FLAGS = ['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND',
         '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--ignore-gpu-blocklist']
NO_RTC = 'delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection;'

p = argparse.ArgumentParser()
p.add_argument('--page', default='page2d.html')
p.add_argument('--size', default='1920x1080')
p.add_argument('--fps', type=int, default=24)
p.add_argument('--dur', type=float, default=10)
p.add_argument('--workers', type=int, default=1)
p.add_argument('--chunk-s', type=float, default=30)
p.add_argument('--cap', default='jpeg', choices=['jpeg', 'png', 'blob'])
p.add_argument('--enc', default='x264', choices=['x264', 'vt', 'none'])
p.add_argument('--preset', default='veryfast')
p.add_argument('--threads', type=int, default=0, help='x264 threads per encoder (0: its own pick)')
p.add_argument('--angle', default='metal')  # metal | swiftshader | '' (Chromium's own pick)
p.add_argument('--ss', type=float, default=2)
p.add_argument('--three', default=os.environ.get('THREE_DIR', ''))
p.add_argument('--exe', default=os.environ.get('CHROME', ''))
p.add_argument('--out', default='out')
p.add_argument('--frames', default='', help='only these frame numbers, comma list (stills)')
p.add_argument('--no-sandbox', dest='sandbox', action='store_false', help="Chromium's own sandbox off (Playwright's default is off)")
a = p.parse_args()
W, H = map(int, a.size.split('x'))
N = round(a.fps * a.dur)
out = pathlib.Path(a.out); shutil.rmtree(out, ignore_errors=True); (out / 'chunks').mkdir(parents=True)

peak = [0, 0, 0]  # all, browsers, encoders (RSS sums: shared pages counted per process, so high)
def sample():
    me = psutil.Process()
    while True:
        tot = br = en = 0
        for c in [me, *me.children(recursive=True)]:
            try: m = c.memory_info().rss; n = c.name()
            except psutil.Error: continue
            tot += m; en += m if n == 'ffmpeg' else 0; br += m if 'hrom' in n or 'headless' in n else 0
        peak[:] = max(peak[0], tot), max(peak[1], br), max(peak[2], en); time.sleep(.25)
threading.Thread(target=sample, daemon=True).start()

async def serve(route):
    url = route.request.url
    if not url.startswith(ORIGIN):
        return await route.abort()
    rel = url[len(ORIGIN):].split('?')[0]
    f = (pathlib.Path(a.three) / rel[6:]) if rel.startswith('three/') else HERE / rel
    if not f.is_file():
        return await route.fulfill(status=404)
    await route.fulfill(body=f.read_bytes(), content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')

def enc_args(k):
    i = ['ffmpeg', '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png' if a.cap == 'png' else 'mjpeg',
         '-framerate', str(a.fps), '-i', '-']
    o = str(out / 'chunks' / f'{k}.mp4')
    col = ['-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
           '-g', str(a.fps * 2), '-movflags', '+faststart']
    if a.enc == 'x264':
        return i + ['-c:v', 'libx264', '-preset', a.preset, '-crf', '16', '-x264-params', 'open-gop=0'] + (['-threads', str(a.threads)] if a.threads else []) + col + [o]
    return i + ['-c:v', 'h264_videotoolbox', '-q:v', '75'] + col + [o]

ready_at = []
stats = {'render_ms': 0., 'cap_ms': 0., 'write_ms': 0., 'frames': 0}
hashes = {}
async def worker(pw, q, wid):
    args = FLAGS + ([f'--use-angle={a.angle}'] if a.angle else [])
    if a.angle == 'swiftshader':
        args += ['--enable-unsafe-swiftshader']
    b = await pw.chromium.launch(executable_path=a.exe or None, args=args, chromium_sandbox=a.sandbox)
    ctx = await b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, service_workers='block')
    await ctx.add_init_script(NO_RTC)
    await ctx.route('**/*', serve)
    page = await ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    t0 = time.perf_counter()
    await page.goto(f'{ORIGIN}{a.page}?dur={a.dur}&ss={a.ss}')
    await page.wait_for_function('window.READY === true', timeout=180_000)
    ready_s = time.perf_counter() - t0
    gpu = await page.evaluate('window.GPUINFO || null')
    ready_at.append(time.perf_counter())
    while not q.empty():
        k, frames = q.get_nowait()
        enc = None if a.enc == 'none' else await asyncio.create_subprocess_exec(*enc_args(k), stdin=subprocess.PIPE)
        for f in frames:
            t1 = time.perf_counter()
            await page.evaluate('t => window.render(t)', f / a.fps)
            t2 = time.perf_counter()
            if a.cap == 'blob':
                import base64
                img = base64.b64decode((await page.evaluate("document.querySelector('canvas').toDataURL('image/jpeg', .9)")).split(',')[1])
            else:
                img = await page.screenshot(type=a.cap, **({'quality': 90} if a.cap == 'jpeg' else {}))
            t3 = time.perf_counter()
            hashes[f] = hashlib.md5(img).hexdigest()
            if a.frames:
                (out / f'still_{f}.{"png" if a.cap == "png" else "jpg"}').write_bytes(img)
            if enc:
                enc.stdin.write(img); await enc.stdin.drain()
            t4 = time.perf_counter()
            stats['render_ms'] += (t2 - t1) * 1e3; stats['cap_ms'] += (t3 - t2) * 1e3; stats['write_ms'] += (t4 - t3) * 1e3
            stats['frames'] += 1
        if enc:
            enc.stdin.close(); await enc.wait()
    await b.close()
    return {'ready_s': round(ready_s, 2), 'gpu': gpu, 'errors': errs[:3]}

async def main():
    frames = [int(x) for x in a.frames.split(',') if x] if a.frames else list(range(N))
    per = max(1, round(a.chunk_s * a.fps))
    q = asyncio.Queue()
    for k in range(0, len(frames), per):
        q.put_nowait((k // per, frames[k:k + per]))
    t0 = time.perf_counter()
    async with async_playwright() as pw:
        info = await asyncio.gather(*[worker(pw, q, i) for i in range(a.workers)])
    wall = time.perf_counter() - t0
    loop = time.perf_counter() - t0 - (sum(ready_at) / len(ready_at) - t0)  # from the mean worker ready
    res = {'page': a.page, 'size': a.size, 'fps': a.fps, 'dur': a.dur, 'workers': a.workers, 'cap': a.cap, 'enc': a.enc,
           'preset': a.preset, 'threads': a.threads, 'angle': a.angle, 'ss': a.ss, 'frames': stats['frames'], 'wall_s': round(wall, 1),
           'fps_out': round(stats['frames'] / wall, 2), 'fps_loop': round(stats['frames'] / loop, 2),
           'start_s': round(sum(ready_at) / len(ready_at) - t0, 2),
           'ms_render': round(stats['render_ms'] / stats['frames'], 1), 'ms_capture': round(stats['cap_ms'] / stats['frames'], 1),
           'ms_write': round(stats['write_ms'] / stats['frames'], 1), 'peak_gb': round(peak[0] / 2**30, 2), 'peak_browsers_gb': round(peak[1] / 2**30, 2), 'peak_enc_gb': round(peak[2] / 2**30, 2),
           'ready_s': info[0]['ready_s'], 'gpu': info[0]['gpu'], 'errors': info[0]['errors'],
           'hash': hashlib.md5(''.join(hashes[f] for f in sorted(hashes)).encode()).hexdigest()}
    chunks = sorted((out / 'chunks').glob('*.mp4'), key=lambda x: int(x.stem))
    if a.enc != 'none' and not a.frames:
        (out / 'list.txt').write_text(''.join(f"file '{c.resolve()}'\n" for c in chunks))
        t1 = time.perf_counter()
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(out / 'list.txt'),
                        '-c', 'copy', '-movflags', '+faststart', str(out / 'shot.mp4')], check=True)
        res['join_s'] = round(time.perf_counter() - t1, 2)
        res['chunks'] = len(chunks)
        res['mb'] = round((out / 'shot.mp4').stat().st_size / 2**20, 1)
    (out / 'hashes.json').write_text(json.dumps(hashes))
    print(json.dumps(res))

asyncio.run(main())
