"""Plan 59 phase 0: load escape.html under each lock set and report what reached the local listeners.

Modes: raw (no locks), route (request blocking only), flags (proxy, DNS, WebRTC policy, RTC init script),
sbx (macOS sandbox-exec only), all, route_flags (the pick), flags_no_rtc_script, flags_loopback_bypass
(flags without --proxy-bypass-list=<-loopback>). Not repo code; see ../code-shots-poc.md.
"""
import asyncio, http.server, json, os, pathlib, socket, sys, threading
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).parent
hits = []
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self): hits.append(self.path.split('?')[0]); self.send_response(200); self.end_headers(); self.wfile.write(b'x')
    do_POST = do_GET
    def log_message(self, *a): pass
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', 18765), H).serve_forever, daemon=True).start()
u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); u.bind(('127.0.0.1', 13478))
threading.Thread(target=lambda: [hits.append('udp:13478') for _ in iter(lambda: u.recv(2048), None)], daemon=True).start()

FLAGS = ['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND',
         '--webrtc-ip-handling-policy=disable_non_proxied_udp']
NO_RTC = 'delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection;'

async def serve(route):
    if not route.request.url.startswith('https://bundle.helm/'):
        return await route.abort()
    f = HERE / route.request.url[len('https://bundle.helm/'):].split('?')[0]
    await route.fulfill(body=f.read_bytes(), content_type='text/html') if f.is_file() else await route.fulfill(status=404)

async def run(mode, exe, sandbox):
    hits.clear()
    locks = {'raw': set(), 'route': {'route'}, 'flags': {'flags'}, 'sbx': {'sbx'}, 'all': {'route', 'flags', 'sbx'},
             'route_flags': {'route', 'flags'}, 'flags_no_rtc_script': {'flags', 'no_rtc_script'},
             'flags_loopback_bypass': {'flags', 'loopback_bypass'}}[mode]
    use_exe = os.environ['SBX_WRAPPER'] if 'sbx' in locks else exe
    async with async_playwright() as pw:
        flags = [f for f in FLAGS if not ('loopback_bypass' in locks and 'bypass' in f)] + os.environ.get('FLAGS_EXTRA', '').split()
        b = await pw.chromium.launch(executable_path=use_exe, args=flags if 'flags' in locks else [],
                                     chromium_sandbox=sandbox)
        ctx = await b.new_context(service_workers='block' if 'route' in locks else 'allow')
        if 'flags' in locks and 'no_rtc_script' not in locks:
            await ctx.add_init_script(NO_RTC)
        page = await ctx.new_page()
        if 'route' in locks:
            await ctx.route('**/*', serve)
            url = 'https://bundle.helm/escape.html'
        else:
            url = (HERE / 'escape.html').resolve().as_uri()  # raw/flags/sbx: no route, so the page comes from file://
        await page.goto(url)
        await page.wait_for_function('window.RESULT', timeout=30_000)
        res = await page.evaluate('window.RESULT')
        await asyncio.sleep(1)
        await b.close()
    return {'mode': mode, 'chromium_sandbox': sandbox, 'listener_hits': sorted(set(hits)),
            'reached': {k: v for k, v in res.items() if not v.startswith(('blocked', 'timeout'))}, 'page': res}

if __name__ == '__main__':
    exe, sandbox = os.environ['CHROME'], os.environ.get('CHROMIUM_SANDBOX', '1') == '1'
    for m in sys.argv[1:] or ['raw', 'route', 'flags', 'sbx', 'all']:
        try:
            print(json.dumps(asyncio.run(run(m, exe, sandbox))), flush=True)
        except Exception as e:
            print(json.dumps({'mode': m, 'chromium_sandbox': sandbox, 'error': str(e)[:300]}), flush=True)
