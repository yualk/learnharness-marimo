"""Run a public reconstructed three-card chat against a clean disposable plugin store.
Scopes: real saved tools/RPC/normalization/validation/renderer/Python+WS, NOT a packaged Electron host.
"""
import argparse, contextlib, hashlib, json, os, platform, re, sys, tempfile, time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from multi_fixture import CASES
from run import HERE, audit, attach_errors, backend, external_guard, git, markcheck, ms, redact, shell_server, src_hash
RECORDS=('pid','simpson','finance')

def write(p,obj):p.write_text(json.dumps(obj,indent=2),encoding="utf8")
def assert_rpc(r):
    if not r.get('ok'):raise RuntimeError(redact(r.get('error')))
    return r['result']
def oracle(fr,case,which):
    if not fr.get_by_text(case['expected'][which],exact=True).last.is_visible():return False
    if not fr.locator(case['mark']).first.is_visible():return False
    if case.get('also') and not fr.locator(case['also']).first.is_visible():return False
    if case.get('plot_check') and markcheck(fr,case['plot_check'],'changed' if which else 'initial'):return False
    return True
def snapshot(fr):
    return fr.evaluate("""()=>{const w=document.documentElement.clientWidth,r=document.querySelector('#App')?.getBoundingClientRect();
    const flat=n=>Array.from(n.querySelectorAll('*')).flatMap(el=>[el,...el.shadowRoot?flat(el.shadowRoot):[]]);
    const seen=e=>e.getClientRects().length&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&e.getBoundingClientRect().height>0;
    const all=flat(document);const metrics=e=>{const b=e.getBoundingClientRect();return {tag:e.localName,pixels:Math.round(b.width),left:Math.round(b.left),right_gap:Math.round(w-b.right)}};
    const dtype=/^(?:float(?:32|64)|int(?:32|64)|object|str|bool|string)$/i;
    const dtype_labels=all.filter(e=>seen(e)&&[...e.childNodes].some(n=>n.nodeType===3&&dtype.test(n.textContent.trim()))).map(e=>e.textContent.trim().slice(0,30));
    return {width:w,overflow:document.documentElement.scrollWidth-w,app_width:r?.width,visible_dtype:dtype_labels,
     significant:all.filter(e=>seen(e)&&e.matches('table,canvas.heatmap-select__canvas,marimo-table,marimo-plotly,marimo-vega')).map(metrics).slice(0,18),
     disclosure:all.filter(e=>seen(e)&&e.matches('details,button[aria-expanded]')).map(e=>({label:e.innerText.slice(0,65),expanded:e.getAttribute('aria-expanded')??e.open})).slice(0,12),
     cell_diagnostic:all.filter(e=>seen(e)&&e.matches('marimo-error-output,[data-testid*=error-output]')).map(e=>e.innerText.slice(0,280)).slice(0,6)} }""")

def trial(browser,repo,boot,details,req,sport,layout,width,theme,out,deadline_ms,block_plotly=False,quiet=False):
    allowed={('127.0.0.1',sport)};network=[];t=ms()
    rec={'width':width,'theme':theme,'layout':layout,'cards':{k:{} for k in RECORDS},'diagnostics':[], 'ws':[], 'trust_before':{}, 'runtime_events':[]}
    with browser.new_context(viewport={'width':width,'height':1880 if layout=='simultaneous' else 900},color_scheme=theme,device_scale_factor=1,service_workers='block') as ctxt:
        external_guard(ctxt,network,allowed)
        chunks=[];blocked=[];rec['asset_observations']=chunks;rec['blocked_modules']=blocked
        module_re=re.compile(r'/assets/Plot-[\w-]+\.js$')
        if block_plotly:
            def block(r):
                path=urlsplit(r.request.url).path
                if module_re.search(path):blocked.append([round(ms()-t),path.split('/')[-1]]);return r.abort()
                return r.fallback()
            ctxt.route('**/*',block)
        page=ctxt.new_page();attach_errors(page,network);page.set_default_timeout(1600)
        def rpc(source,op,arg=None):
            if source['frame']!=page.main_frame or source['frame'].url!=f'http://127.0.0.1:{sport}/bench':raise ValueError('not benchmark host')
            if op not in ['get-state','ensure-ready','update-settings']:raise ValueError('unknown benchmark call')
            if op=='update-settings' and arg!={'patch':{'trustLocalPython':True}}:raise ValueError('not the benchmark consent step')
            reply=req({'op':op,'input':arg})
            for n in reply.get('notices',[]):
                if n['topic']=='runtime-status':
                    data=n['data'];rec['runtime_events'].append([round(ms()-t),data['phase']])
                    if data.get('baseUrl'):allowed.add(('127.0.0.1',urlsplit(data['baseUrl']).port))
            if op in ('get-state','ensure-ready') and reply.get('ok'):
                data=reply['result'].get('runtime',reply['result'])
                if data.get('baseUrl'):allowed.add(('127.0.0.1',urlsplit(data['baseUrl']).port))
            return reply
        page.expose_binding('multiRpc',rpc)
        page.on('requestfinished',lambda r:chunks.append({'name':urlsplit(r.url).path.split('/')[-1],'finished_ms':round(ms()-t),'response_end_ms':r.timing['responseEnd']}) if re.search(r'/(Plot|run-page|index)-[\w-]+\.js$',urlsplit(r.url).path) else None)
        def socket(ws):
            r={'path':redact(urlsplit(ws.url).path),'open_ms':round(ms()-t),'received':0,'sent':0,'errors':[]};rec['ws'].append(r)
            ws.on('framereceived',lambda _:r.update(received=r['received']+1));ws.on('framesent',lambda _:r.update(sent=r['sent']+1))
            ws.on('socketerror',lambda e:r['errors'].append(redact(e)))
        page.on('websocket',socket)
        page.goto(f'http://127.0.0.1:{sport}/bench',wait_until='domcontentloaded')
        bg,fg,card,muted,border,ring = ('#141414','#e6e6e6','#1c1c1c','#8d8d8d','#434343','#8d8d8d') if theme=='dark' else ('#eff1f5','#4c4f69','#e6e9ef','#6c6f85','#ccd0da','#8839ef')
        page.add_style_tag(content=f':root{{--foreground:{fg};--card-foreground:{fg};--background:{bg};--card:{card};--muted:{card};--muted-foreground:{muted};--border:{border};--ring:{ring};--font-sans:system-ui,sans-serif;--font-mono:monospace;}}')
        page.add_style_tag(content=boot['css']);page.add_script_tag(content=boot['js'])
        page.evaluate('([x,y,z])=>window.installMulti(x,y,z)',[details,theme,layout]);page.wait_for_function("()=>document.querySelectorAll('.lh-marimo-card').length===3 && !document.querySelector('iframe')");page.wait_for_timeout(250)
        rec['trust_before']={'notebook_iframes':page.locator('article iframe').count(),'websockets':len(rec['ws']), 'backend_phase':assert_rpc(req({'op':'get-state'}))['runtime']['phase']}
        if list(rec['trust_before'].values())!=[0,0,'idle']:raise RuntimeError('trust precondition failed')
        # t=0 is actual persisted consent resuming an existing clean venv (prior create/validation is not timed).
        t=ms();page.evaluate("()=>{window.multiStart=performance.now();window.flipTrust()}")
        scrolled=False;frames={};ready=set();st=ms()
        while ms()-st<deadline_ms and len(ready)<len(RECORDS):
            for key in RECORDS:
                item=rec['cards'][key];wrap=page.locator('#'+key)
                node=wrap.locator('iframe')
                if not node.count():continue
                item.setdefault('iframe_observed_ms',round(ms()-t))
                try:
                    fr=node.element_handle(timeout=500).content_frame()
                    if not fr or not node.evaluate("e=>e.classList.contains('lh-marimo-loaded')&&!e.inert"):continue
                    item.setdefault('parent_revealed_ms',round(ms()-t))
                    banner=wrap.locator('.lh-marimo-banner')
                    if banner.is_visible() and 'first_failure_banner_ms' not in item:
                        item.update(first_failure_banner_ms=round(ms()-t),failure_banner=redact(banner.inner_text()),retry_visible=banner.get_by_role('button',name='Retry').is_visible())
                    if key not in ready and oracle(fr,CASES[key],0):
                        ready.add(key);frames[key]=fr;item['initial_visible_oracle_ms']=round(ms()-t)
                except Exception as e:
                    item['last_probe_detail']=redact(e)
            if block_plotly and len(ready)==1 and all(rec['cards'][x].get('retry_visible') for x in ('pid','finance')):break
            if layout=='scroll' and not scrolled and (len(ready)>=2 or ms()-st>=6500):
                rec['before_scroll']={'ready':sorted(ready),'last_iframe_count':page.locator('#finance iframe').count(),'scroll_elapsed_ms':round(ms()-t)}
                page.locator('#finance').evaluate("e=>e.scrollIntoView({block:'center'})");scrolled=True
            page.wait_for_timeout(55)
        rec['all_first_correct_ms']=max((rec['cards'][k]['initial_visible_oracle_ms'] for k in ready),default=None) if len(ready)==3 else None
        # Change all three controls in a tight sequence, no waiting for the first card to respond before the last input.
        # A named native checkbox click is a real input, not a bridge-ready signal.
        starts={}
        for key in RECORDS:
            item=rec['cards'][key]
            if key not in ready:continue
            fr=frames[key]
            try:
                starts[key]=ms();c=CASES[key]['action'];q=fr.get_by_role(c['role'],name=c['name'],exact=True);q.focus(timeout=1800);q.press(c['key'],timeout=1800)
            except Exception as e:item['input_error']=redact(e)
        until=ms()+min(deadline_ms,15000)
        while starts and ms()<until:
            for key in list(starts):
                try:
                    if oracle(frames[key],CASES[key],1):
                        at=ms();rec['cards'][key].update(changed_oracle_ms=round(at-t),input_to_oracle_ms=round(at-starts.pop(key)))
                except Exception as e:rec['cards'][key]['last_input_probe']=redact(e)
            if starts:page.wait_for_timeout(55)
        rec['all_input_verified_ms']=max((i.get('changed_oracle_ms',0) for i in rec['cards'].values()),default=0) if all('changed_oracle_ms' in i for i in rec['cards'].values()) else None
        for key in RECORDS:
            wrap=page.locator('#'+key);item=rec['cards'][key]
            try:
                item['shell_status']=redact(wrap.inner_text(timeout=1500));node=wrap.locator('iframe')
                if node.count() and (fr:=node.element_handle(timeout=1000).content_frame()):
                    item['visual']=snapshot(fr);item['audit']=audit(fr,'body','input,button,'+CASES[key]['mark'],width)
                    if key=='simpson':
                        item['visible_dtype_guard']=not item['visual']['visible_dtype']
                        if quiet:
                            a=fr.get_by_text('Inspect rows',exact=True).first
                            item['collapsed_default']=a.is_visible() and not fr.locator('marimo-table').first.is_visible()
                            a.click(timeout=2000);fr.locator('marimo-table').first.wait_for(timeout=3000)
                            exp=snapshot(fr);item['expanded_visible_dtype']=exp['visible_dtype']
                            a.click(timeout=2000)
                    if key=='finance':
                        marks=[m for m in item['visual']['significant'] if m['tag']=='canvas']
                        item['centered_heatmap_guard']=bool(marks and abs(marks[0]['left']-marks[0]['right_gap'])<=8)
                    item['overflow_guard']=item['visual']['overflow']<=1
                    if key not in ready:item['visible_failure']=redact(fr.locator('body').inner_text(timeout=1500))
                wrap.screenshot(path=str(out/(key+'.png')),animations='disabled',timeout=5000)
            except Exception as e:item['diagnostic_error']=redact(e)
        rec['dom_settled_scope']='bridge messages are diagnostic, not an image oracle'
        rec['negative_diagnostic_pass']=bool(blocked and all(rec['cards'][k].get('retry_visible') for k in ('pid','finance')) and 'changed_oracle_ms' in rec['cards']['simpson']) if block_plotly else None
        rec['events']=page.evaluate('()=>window.traceMulti');rec['diagnostics']=list(dict.fromkeys(network))
        rec['scheduler_scope']='polling-observed upper bound, click arms sequential; screenshots/visual audit collected AFTER timing, changed state'
        page.evaluate('()=>window.releaseMulti()')
    return rec

def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--repo',type=Path,required=True);ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--chromium',type=Path);ap.add_argument('--width',type=int,choices=(360,820),default=820);ap.add_argument('--theme',choices=('dark','light'),default='light');ap.add_argument('--layout',choices=('simultaneous','scroll'),default='simultaneous');ap.add_argument('--deadline',type=int,default=45,help='wall-clock seconds for initial 3 oracles; 190 recommended for Windows repro');ap.add_argument('--block-plotly',action='store_true',help='Fault injection: abort Plot-* asset, require explicit Retry on both Plotly cards and live Simpson');ap.add_argument('--quiet-authoring',action='store_true',help='Different source, not a performance comparison: test new portable quiet table in initially closed accordion');a=ap.parse_args()
    if a.deadline<8:ap.error('use 8s or longer')
    repo=a.repo.resolve();out=a.out.resolve();out.mkdir(parents=True,exist_ok=False)
    manifest={'head':git(repo,'rev-parse','HEAD'),'source':src_hash(repo),'platform':platform.platform(),'dirty_src':bool(git(repo,'status','--porcelain','--','src')),'runner_sha256':hashlib.sha256(b''.join((HERE/k).read_bytes() for k in ('multicard.py','multi_fixture.py','multi_adapter.mts','families.py','run.py','audit.js'))).hexdigest(),'scope':'reconstructed public workloads; not original Windows artifacts; fresh browser, real cold server, warm installed wheels; service workers blocked and offline strict; NOT Electron'}
    try:
        with sync_playwright() as pw, tempfile.TemporaryDirectory(prefix='lh-multicard-') as d:
            tmp=Path(d)
            with pw.chromium.launch(executable_path=str(a.chromium) if a.chromium else None) as browser,shell_server() as sport,backend(repo,tmp,tmp/'adapter.log','multi_adapter.mts') as (boot,req):
                manifest.update(browser=browser.version,quiet_authoring=a.quiet_authoring,block_plotly=a.block_plotly);assert_rpc(req({'op':'update-settings','input':{'patch':{'trustLocalPython':True,'sessionTtlSeconds':30}}}))
                details=[]
                for k in RECORDS:
                    c=CASES[k];source=c['source']
                    if a.quiet_authoring and k=='simpson':source=source.replace('_table=mo.ui.table(_subset)',"_table=mo.accordion({'Inspect rows':lh_table(_subset)}, expanded=False)").replace('mo.vstack([_table,mo.md(_message)])','mo.vstack([mo.md(_message),_table])')
                    v=assert_rpc(req({'op':'fixture','args':{'title':c['title'],'summary':'Reconstructed public development workload','code':source}}));details.append((k,v))
                    manifest.setdefault('fixtures',{})[k]={'title':c['title'],'validation_ms':v['validationMs'],'export_sha256':hashlib.sha256(assert_rpc(req({'op':'get-source','input':{'id':v['visualizerId']}}))['code'].encode()).hexdigest()}
                assert_rpc(req({'op':'update-settings','input':{'patch':{'trustLocalPython':False}}}));write(out/'manifest.json',manifest)
                rec=trial(browser,repo,boot,details,req,sport,a.layout,a.width,a.theme,out,a.deadline*1000,a.block_plotly,a.quiet_authoring);write(out/'result.json',rec)
                print('all correct / all input verified ms:',rec['all_first_correct_ms'],rec['all_input_verified_ms'],flush=True)
                return 0 if (rec['negative_diagnostic_pass'] if a.block_plotly else rec['all_input_verified_ms'] is not None) else 1
    except Exception as e:manifest['setup_or_protocol_error']=redact(e);print(manifest['setup_or_protocol_error'],flush=True);return 2
    finally:write(out/'manifest.json',manifest)
if __name__=='__main__':sys.exit(main())
