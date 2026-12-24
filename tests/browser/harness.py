"""Local shell, runtime adapter and network guard for the browser test."""
import contextlib, json, queue, re, subprocess, threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
TIMEOUT = 60000

def redact(s):
    return re.sub(r'(/r/|access_token=)[a-zA-Z0-9_-]+',r'\1[redacted]',str(s))[:600]

@contextlib.contextmanager
def backend(repo,data,log):
    # Binding a dedicated repo prevents a candidate check accidentally loading the incumbent's normalizer.
    cli=repo/"node_modules"/"tsx"/"dist"/"cli.mjs"
    if not cli.exists(): raise RuntimeError("Missing repo dev dependencies; install .sdk then npm ci")
    with log.open('w',encoding='utf-8') as err:
        p=subprocess.Popen(["node","--import","tsx",str(HERE/"adapter.mts"),str(repo),str(data)],cwd=repo,stdin=subprocess.PIPE,
                           stdout=subprocess.PIPE,stderr=err,text=True,encoding="utf-8",bufsize=1)
        lines=queue.Queue()
        def reader():
            for line in p.stdout: lines.put(line)
            lines.put(None)
        threading.Thread(target=reader,daemon=True).start()
        def read(secs):
            try: line=lines.get(timeout=secs)
            except queue.Empty: raise RuntimeError("runtime transport timeout")
            if not line: raise RuntimeError("runtime adapter exited: "+redact(log.read_text(errors='replace')[-650:]))
            return json.loads(line)
        def req(obj):
            p.stdin.write(json.dumps(obj)+'\n');p.stdin.flush();return read(180)
        try: yield read(600),req
        finally:
            if p.poll() is None:
                p.stdin.close()
                try: p.wait(timeout=35)
                except subprocess.TimeoutExpired: p.kill();p.wait()

def frame_of(page):
    node=page.locator('iframe.lh-marimo-loaded').first
    node.wait_for(state='visible',timeout=TIMEOUT)
    if node.get_attribute('inert') is not None: raise RuntimeError('iframe still inert')
    return node.element_handle().content_frame()

@contextlib.contextmanager
def shell_server():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path!='/bench':self.send_error(404);return
            html=b'<!doctype html><meta charset=utf-8><style>html,body{margin:0}body{background:var(--background);color:var(--foreground);font:16px system-ui}</style><main></main>'
            if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':self.send_error(400);return
            self.send_response(200);self.send_header('Content-Type','text/html');self.send_header('Content-Length',str(len(html)));self.end_headers();self.wfile.write(html)
        def log_message(self,*a):pass
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as srv:
        worker=threading.Thread(target=srv.serve_forever,daemon=True);worker.start()
        try:yield srv.server_port
        finally:srv.shutdown();worker.join()
def mount(page,boot,item,scheme):
    origin='http://127.0.0.1:'+str(boot['shell_port'])
    page.goto(origin+'/bench',wait_until='domcontentloaded')
    # LearnHarness cbc191211 src/core/themes.ts Default (dark) and Catppuccin Latte (light),
    # same role mapping as themeVars(). System fonts rather than bundled Electron fonts.
    bg,fg,card,muted,border,ring = ('#141414','#e6e6e6','#1c1c1c','#8d8d8d','#434343','#8d8d8d') if scheme=='dark' else ('#eff1f5','#4c4f69','#e6e9ef','#6c6f85','#ccd0da','#8839ef')
    page.add_style_tag(content=f':root{{--foreground:{fg};--card-foreground:{fg};--background:{bg};--card:{card};--muted:{card};--muted-foreground:{muted};--border:{border};--ring:{ring};--font-sans:system-ui,sans-serif;--font-mono:monospace;}}')
    page.add_style_tag(content=boot['css']);page.add_script_tag(content=boot['js'])
    page.evaluate('([rec,state,settings,scheme])=>{window.releaseBench=window.mountBench(rec,state,settings,scheme)}',[item['record'],boot['runtime'],boot['settings'],scheme])

def external_guard(context,errors,allowed):
    # Deny network requests outside exact loopback endpoints. Local code and fixtures only.
    def route(r):
        u=urlsplit(r.request.url)
        if u.scheme in ('http','https') and (u.hostname,u.port) not in allowed:
            errors.append('external request: '+(u.hostname or 'unknown'));return r.abort()
        return r.continue_()
    context.route('**/*',route)
    def ws(w):
        u=urlsplit(w.url)
        if (u.hostname,u.port) in allowed and u.scheme in ('ws','wss'):w.connect_to_server()
        else:errors.append('external websocket');w.close()
    context.route_web_socket('**/*',ws)
