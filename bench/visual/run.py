"""Phase 0: checked-in, public dev evaluator. No reserve or automatic promotion."""
import argparse, contextlib, hashlib, importlib.metadata, json, math, os, platform, queue, re
import secrets, shutil, socket, subprocess, sys, tempfile, threading, time, urllib.request
from pathlib import Path
from urllib.parse import urlsplit
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer

HERE = Path(__file__).resolve().parent
PROTOCOL = json.loads((HERE / "protocol.json").read_text())
AUDIT = (HERE / "audit.js").read_text()
TIMEOUT = PROTOCOL["latency"]["timeout_ms"]
def hashfile(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def ms(): return time.perf_counter_ns()/1e6
def redact(s):
    return re.sub(r'(/r/|access_token=)[a-zA-Z0-9_-]+',r'\1[redacted]',str(s))[:600]
def git(repo,*args): return subprocess.check_output(["git","-C",str(repo),*args],text=True).strip()
def src_hash(repo):
    h=hashlib.sha256()
    for f in sorted((repo/"src").rglob("*")):
        if f.is_file(): h.update(f.relative_to(repo).as_posix().encode()+b'\0'+f.read_bytes()+b'\0')
    return h.hexdigest()

@contextlib.contextmanager
def backend(repo,data,log,adapter="adapter.mts"):
    # Binding a dedicated repo prevents a candidate check accidentally loading the incumbent's normalizer.
    cli=repo/"node_modules"/"tsx"/"dist"/"cli.mjs"
    if not cli.exists(): raise RuntimeError("Missing repo dev dependencies; install .sdk then npm ci")
    with log.open('w',encoding='utf-8') as err:
        p=subprocess.Popen(["node","--import","tsx",str(HERE/adapter),str(repo),str(data)],cwd=repo,stdin=subprocess.PIPE,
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

@contextlib.contextmanager
def edit(py,source,tmp,port):
    token=secrets.token_urlsafe(24)
    ff=tmp/"token";ff.write_text(token)
    # Vanilla marimo defaults edit sessions to not running; this test-specific ordinary public config opts in to reviewed fixture execution.
    (tmp/"pyproject.toml").write_text("[tool.marimo.runtime]\nauto_instantiate = true\n")
    url=f"http://127.0.0.1:{port}"
    env={k:v for k,v in os.environ.items() if k.upper() in {'PATH','HOME','LOCALAPPDATA','SYSTEMROOT','TEMP','TMP','TMPDIR','USERPROFILE','XDG_CONFIG_HOME','XDG_CACHE_HOME','LANG','MPLCONFIGDIR','LANGUAGE'}}
    env.update(PYTHONUTF8='1',MARIMO_SKIP_UPDATE_CHECK='1')
    args=[str(py),'-m','marimo','edit',str(source),'--headless','--skip-update-check','--host','127.0.0.1','--port',str(port),'--token','--token-password-file',str(ff),'--session-ttl','1']
    with (tmp/"edit.log").open('w') as log:
        p=subprocess.Popen(args,cwd=tmp,stdout=log,stderr=log,env=env,stdin=subprocess.DEVNULL)
        try:
            end=time.monotonic()+45
            while time.monotonic()<end:
                if p.poll() is not None: raise RuntimeError('marimo edit failed: '+redact((tmp/'edit.log').read_text(errors="replace")[-500:]))
                try:
                    with socket.create_connection(('127.0.0.1',port),timeout=.3): break
                except OSError: time.sleep(.1)
            else: raise RuntimeError("marimo edit did not start")
            yield url+"/?access_token="+token
        finally:
            p.terminate()
            try: p.wait(timeout=10)
            except subprocess.TimeoutExpired:p.kill();p.wait()
def open_port():
    with socket.socket() as s: s.bind(('127.0.0.1',0));return s.getsockname()[1]
def markcheck(frame,check,which):
    if not check:return 'unresolved: no independent chart mark oracle'
    node=frame.locator(check['selector']).first
    if check.get('type')=='plotly-point':
        actual=node.evaluate('(el,s)=>el.data?.[s.trace]?.[s.axis]?.[s.index]',check)
        if actual is None or not math.isclose(float(actual),check[which],rel_tol=0,abs_tol=check.get('atol',1e-8)):return 'wrong plotted point'
    else:
        actual=node.get_attribute(check['attr']) if 'attr' in check else node.inner_text()
        if str(actual).strip()!=str(check[which]):return 'wrong mark value'
    return None

def probe(frame,case,which,need_mark=True):
    label=frame.get_by_text(case['expected'][which],exact=True).last
    label.wait_for(state='visible',timeout=TIMEOUT)
    if need_mark:frame.locator(case['mark']).first.wait_for(state='visible',timeout=TIMEOUT)
    # Wait for the browser's painting opportunity after both text & relevant marks exist.
    frame.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    return markcheck(frame,case.get('plot_check'),'changed' if which else 'initial') if need_mark else None

def frame_of(page):
    node=page.locator('iframe.lh-marimo-loaded').first
    node.wait_for(state='visible',timeout=TIMEOUT)
    if node.get_attribute('inert') is not None: raise RuntimeError('iframe still inert')
    return node.element_handle().content_frame()
def audit(frame,scope='body',essential=None,width=None):
    return frame.evaluate(AUDIT,dict(zone=scope,essential=essential,width=width))

def prove_interaction(frame,case,on_changed=None):
    spec=case['action'];control=frame.get_by_role(spec['role'],name=spec['name'],exact=True)
    if control.count()!=1: raise RuntimeError('expected one labelled control, found '+str(control.count()))
    control.focus()
    if not control.evaluate("n=>n.matches(':focus, :focus-within')"):raise RuntimeError("control did not receive keyboard focus")
    t=ms();control.press(spec['key']);issue=probe(frame,case,1);elapsed=ms()-t
    if on_changed:on_changed()
    # Restore initial state using pointer (all canonical actions are toggles unless explicitly specified).
    if 'pointer_reset' in case:
        reset=case['pointer_reset'];frame.get_by_role(reset['role'],name=reset['name'],exact=True).click()
    else:control.click()
    reset_issue=probe(frame,case,0)
    return elapsed,[s for s in [issue,reset_issue] if s]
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
    t=ms();page.evaluate('([rec,state,settings,scheme])=>{window.releaseBench=window.mountBench(rec,state,settings,scheme)}',[item['record'],boot['runtime'],boot['settings'],scheme]);return t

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
def attach_errors(page,errors):
    page.on('pageerror',lambda e:errors.append(redact(e)))
    page.on('console',lambda msg: errors.append(redact(msg.text)) if msg.type=='error' else None)
    page.on('requestfailed',lambda req:errors.append('request failed '+redact(urlsplit(req.url).path)+' '+redact(req.failure)) if req.failure!='net::ERR_ABORTED' else None)
    page.on('response',lambda r: errors.append('HTTP '+str(r.status)+' '+redact(urlsplit(r.url).path)) if r.status>=400 else None)
    page.set_default_timeout(TIMEOUT)

def run_one(browser,boot,item,case,width,scheme,out,paired_id,standalone):
    cwd=out.parent
    records={'partial_coverage':[],'errors':[],'layout':[],'contrast_layout_scope':'visible DOM/open shadow + SVG, not entire WCAG conformity'}
    if case.get('coverage'):records['fixture_scope']=case['coverage']
    context=browser.new_context(viewport={'width':width,'height':900},color_scheme=scheme,device_scale_factor=1,service_workers='block')
    try:
        host_port=urlsplit(boot['runtime']['baseUrl']).port
        external_guard(context,records['errors'],{('127.0.0.1',boot['shell_port']),('127.0.0.1',host_port)})
        page=context.new_page();attach_errors(page,records['errors'])
        t=mount(page,boot,item,scheme);frame=frame_of(page);issue=probe(frame,case,0)
        records['mount_to_visible_mark_and_oracle_ms']=ms()-t
        def logissue(msg):
            if msg:(records['partial_coverage'] if msg.startswith('unresolved:') else records['errors']).append(msg)
        logissue(issue)
        def capture(state):
            card_width=page.locator('.lh-marimo-card').evaluate('n=>n.getBoundingClientRect().width')
            frame_width=frame.evaluate('()=>document.documentElement.clientWidth')
            if abs(card_width-width)>1:records['errors'].append('card width does not match assigned stratum')
            for target,zone,ess in [(page,'main','button, [role=separator],svg path'),(frame,'body','input,button,[role=checkbox],[role=slider],'+case['mark'])]:
                a=audit(target,zone,ess,width);a.update(state=state,card_width=card_width,frame_width=frame_width);records['layout'].append(a)
            page.screenshot(path=str(out.parent/(out.name+'-'+state+'.png')),animations='disabled',full_page=True)
        capture('initial')
        records['input_to_verified_update_ms'],issues=prove_interaction(frame,case,lambda:capture('changed'))
        for m in issues:logissue(m)
        for a in records['layout']:
            records['errors'].extend(a['issues']);records['partial_coverage'].extend(a['unknown'])
            if not a['tested']:records['partial_coverage'].append('unresolved: zero labels audited in scope')
        if frame.locator('canvas,img').count():records['partial_coverage'].append('raster/canvas contrast requires independent pixel/mark inspection')
        if not standalone:records['partial_coverage'].append('standalone edit not run')
        else:
            # Deliberately avoid any plugin bridge or inherited authoring state here.
            with tempfile.TemporaryDirectory() as d:
                tmp=Path(d);f=tmp/'lesson.py';f.write_text(item['normalized'],encoding='utf-8')
                port=open_port()
                with edit(boot['python'],f,tmp,port) as url:
                    sc=browser.new_context(viewport={'width':width,'height':900},color_scheme=scheme,service_workers='block')
                    try:
                        external_guard(sc,records['errors'],{('127.0.0.1',port)})
                        plain=sc.new_page();attach_errors(plain,records['errors']);plain.goto(url,wait_until='domcontentloaded')
                        # marimo edit may require explicit run-all on a fresh untrusted file; never silence failure.
                        label=plain.get_by_text(case['expected'][0],exact=True).last
                        try:label.wait_for(timeout=3000)
                        except Exception:
                            run=plain.get_by_role('button',name=re.compile(r'^Run all( cells)?$',re.I))
                            if run.count()==1:run.click()
                        logissue(probe(plain,case,0));_,issues=prove_interaction(plain,case)
                        for m in issues:logissue(m)
                        records['standalone_edit_interaction']=True
                    finally:sc.close()
    except Exception as e:
        records['errors'].append(redact(e))
        if 'page' in locals():
            try:
                records['failure_ui']=redact(page.locator('body').inner_text(timeout=2000))
                records['frame_diagnostics']=[dict(path=redact(urlsplit(f.url).path), title=redact(f.title()),body=redact(f.locator('body').inner_text(timeout=1000))[:250]) for f in page.frames]
            except Exception:pass

    finally:context.close()
    # Distinguish this exact marimo/pinned-Chromium diagnostic for the explicitly blocked service-worker lane.
    # Preserve original evidence; it precludes normal-mode parity, but isn't misreported as a plugin regression.
    sw=[m for m in records['errors'] if m.startswith("Error registering service worker: TypeError: Cannot read properties of undefined (reading 'active')")]
    if sw:
        records['offline_policy_console']=sw
        records['errors']=[m for m in records['errors'] if m not in sw]
        records['partial_coverage'].append('service-worker registration blocked by offline test policy; normal-worker mode not measured')
    records['partial_coverage']=list(dict.fromkeys(records['partial_coverage']))
    records['errors']=list(dict.fromkeys(records['errors']))
    return records

def main():
    global TIMEOUT
    from playwright.sync_api import sync_playwright
    from families import FAMILIES
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--repo',type=Path,required=True);p.add_argument('--out',type=Path,required=True)
    p.add_argument('--chromium',type=Path);p.add_argument('--families',default='all');p.add_argument('--trials',type=int,default=1)
    p.add_argument('--strata',default='all',help='e.g. 360:light,820:dark');p.add_argument('--reflow',action='store_true')
    p.add_argument('--standalone-edit',action='store_true');p.add_argument('--smoke-timeout-ms',type=int,choices=range(1000,TIMEOUT+1),metavar='MS');args=p.parse_args()
    TIMEOUT=args.smoke_timeout_ms or TIMEOUT
    ids=list(PROTOCOL['families']) if args.families=='all' else args.families.split(',')
    if args.trials<1 or len(ids)!=len(set(ids)) or any(x not in FAMILIES for x in ids):p.error('invalid/missing dev family or trial count')
    strata=PROTOCOL['strata'] if args.strata=='all' else [[int(s.split(':')[0]),s.split(':')[1]] for s in args.strata.split(',')]
    if args.reflow:strata=[*strata,[320,'light'],[320,'dark']]
    if any(w not in [320,360,820] or sc not in ['light','dark'] for w,sc in strata) or len(set(map(tuple,strata)))!=len(strata):p.error('invalid strata')
    repo=args.repo.resolve();out=args.out.resolve();out.mkdir(parents=True,exist_ok=False)
    cells=[(fid,w,sc,j) for fid in ids for w,sc in strata for j in range(args.trials)]
    import random
    random.Random(PROTOCOL['seed']).shuffle(cells)
    manifest=dict(seed=PROTOCOL['seed'],source_clean=(not git(repo,'status','--porcelain','--','src')),head=git(repo,'rev-parse','HEAD'),source_hash=src_hash(repo),protocol_hash=hashfile(HERE/'protocol.json'),fixture_hash=hashfile(HERE/'families.py'), evaluator_hash=hashlib.sha256(b''.join((HERE/f).read_bytes() for f in ('adapter.mts','run.py','audit.js'))).hexdigest(),platform=platform.platform(),python=sys.version,playwright=importlib.metadata.version('playwright'),timeout_ms=TIMEOUT,assigned=len(cells),families=ids,strata=strata,trials=args.trials,cache='fresh-browser-context/warm-runtime; service-workers blocked; network interception disables HTTP cache',panel='public-dev',release_eligible=False)
    def save(): (out/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf8')
    save();fail=0;unknown=0;completed=0
    try:
        with sync_playwright() as pw, tempfile.TemporaryDirectory(prefix='lh-visual-') as d:
            with pw.chromium.launch(executable_path=str(args.chromium) if args.chromium else None) as browser:
                manifest['chromium']=browser.version;save()
                # No user's store/credentials/settings; transient backend outputs are never persisted.
                with shell_server() as sport, backend(repo,Path(d),Path(d)/'backend.stderr') as (boot,req):
                    boot['shell_port']=sport
                    files=sorted(f for f in (repo/'dist').rglob('*') if f.is_file())
                    zips=list((repo/'release').glob('*.zip'))
                    manifest['budget']={'prompt_chars':boot['prompt_chars'],'dist_bytes':sum(f.stat().st_size for f in files) if files else None,'zip_bytes':zips[0].stat().st_size if len(zips)==1 else None}
                    manifest['built_file_hashes']={f.relative_to(repo).as_posix():hashfile(f) for f in files+zips}
                    manifest['budget_pass']=all(manifest['budget'][k] is not None and manifest['budget'][k]<=limit for k,limit in [('prompt_chars',2793),('dist_bytes',150496),('zip_bytes',53031)])

                    manifest['runtime_packages']=json.loads(subprocess.check_output([boot['python'],'-c','import importlib.metadata as m,json;print(json.dumps(sorted((d.metadata["Name"],d.version) for d in m.distributions())))'],text=True))
                    save()
                    with (out/'results.jsonl').open('x',encoding='utf8') as stream:
                        for fid,w,sc,j in cells:
                            case=FAMILIES[fid];k=f'{fid}-{w}-{sc}-{j}';r={'fixture':fid,'width':w,'theme':sc,'trial':j,'pair_id':k}
                            try:
                                item=req({'source':case['source'],'title':fid})
                                if not item.get('ok'):raise RuntimeError('admission '+str(item))
                                r.update(validation_ms=item['validation_ms'],prepare_ms=item['prepare_ms'],export_sha256=hashlib.sha256(item['normalized'].encode()).hexdigest())
                                r.update(run_one(browser,boot,item,case,w,sc,out/k,k,args.standalone_edit))
                            except Exception as exc:r['errors']=[redact(exc)]
                            r['status']='fail' if r.get('errors') else 'unresolved' if r.get('partial_coverage') else 'pass-in-scope'
                            fail+=r['status']=='fail';unknown+=r['status']=='unresolved';completed+=1
                            print(json.dumps(r),file=stream,flush=True);print(k,r['status'],flush=True)
    except Exception as e:manifest['setup_error']=redact(e)
    manifest.update(completed=completed,failed=fail,unresolved=unknown,missing=len(cells)-completed)
    save();return 2 if manifest.get('setup_error') or completed!=len(cells) else 1 if fail or unknown else 0
if __name__=='__main__':sys.exit(main())
