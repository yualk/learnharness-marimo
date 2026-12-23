"""Separate authoring/accessibility proof, not comparable latency. Checks actual table cells in the
3-card stack; the custom element host itself can have no layout box. See multicard.py for timing."""
import argparse,json,tempfile,sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from multicard import CASES,RECORDS,assert_rpc,oracle,snapshot,write
from run import HERE,backend,external_guard,hashfile,redact,shell_server,src_hash

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--repo',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--chromium',type=Path)
    a=p.parse_args();repo=a.repo.resolve();out=a.out.resolve();out.mkdir(parents=True,exist_ok=False)
    r={'source':src_hash(repo),'evaluator':hashfile(Path(__file__)),'guard_clean':False,'scope':'separate quiet-authoring proof; not a timing arm; 820 light rendered Chromium'}
    try:
        with tempfile.TemporaryDirectory() as d,sync_playwright() as pw, pw.chromium.launch(executable_path=str(a.chromium) if a.chromium else None) as b,shell_server() as sport,backend(repo,Path(d),Path(d)/'bench.log','multi_adapter.mts') as (boot,req):
            assert_rpc(req({'op':'update-settings','input':{'patch':{'trustLocalPython':True,'sessionTtlSeconds':30}}}));details=[]
            for k in RECORDS:
                c=CASES[k];source=c['source']
                if k=='simpson':source=source.replace('_table=mo.ui.table(_subset)',"_table=mo.accordion({'Inspect rows':lh_table(_subset)}, expanded=False)").replace('mo.vstack([_table,mo.md(_message)])','mo.vstack([mo.md(_message),_table])')
                details.append((k,assert_rpc(req({'op':'fixture','args':{'title':c['title'],'summary':'Public quiet-table probe','code':source}}))))
            rt=assert_rpc(req({'op':'get-state'}))['runtime'];allowed={('127.0.0.1',sport),('127.0.0.1',urlsplit(rt['baseUrl']).port)}
            with b.new_context(viewport={'width':820,'height':1880},color_scheme='light',service_workers='block') as ctx:
                failures=[];external_guard(ctx,failures,allowed);page=ctx.new_page();url=f'http://127.0.0.1:{sport}/bench'
                def rpc(bridge,op,x=None):
                    if bridge['frame']!=page.main_frame or bridge['frame'].url!=url or op not in ('get-state','ensure-ready'):raise ValueError('not test host read')
                    return req({'op':op,'input':x})
                page.expose_binding('multiRpc',rpc);page.goto(url);page.add_style_tag(content=':root{--card:#e6e9ef;--background:#eff1f5;--foreground:#4c4f69;--card-foreground:#4c4f69;--muted:#e6e9ef;--muted-foreground:#6c6f85;--border:#ccd0da;--font-sans:system-ui;--ring:#8839ef;}')
                page.add_style_tag(content=boot['css']);page.add_script_tag(content=boot['js']);page.evaluate("x=>window.installMulti(x,'light','simultaneous')",details)
                recs={}
                for key in RECORDS:
                    n=page.locator('#'+key+' iframe.lh-marimo-loaded');n.wait_for(timeout=60000);fr=n.element_handle().content_frame()
                    fr.get_by_text(CASES[key]['expected'][0],exact=True).last.wait_for(timeout=45000);fr.locator(CASES[key]['mark']).first.wait_for(timeout=45000)
                    if CASES[key].get('also'):fr.locator(CASES[key]['also']).first.wait_for(timeout=45000)
                    if not oracle(fr,CASES[key],0):raise ValueError('incorrect initial target in '+key)
                    recs[key]=fr
                fr=recs['simpson'];c=CASES['simpson']['action'];fr.get_by_role(c['role'],name=c['name'],exact=True).press(c['key']);fr.get_by_text(CASES['simpson']['expected'][1],exact=True).wait_for(timeout=15000)
                button=fr.get_by_role('button',name='Inspect rows',exact=True).last;table=fr.locator('marimo-table').last;score=table.get_by_text('5',exact=True).last
                wrap=page.locator('#simpson')
                try:
                    r['starts_collapsed']=button.get_attribute('aria-expanded')=='false' and not score.is_visible();r['initial_dtypes']=snapshot(fr)['visible_dtype']
                    wrap.screenshot(path=str(out/'simpson-collapsed.png'),animations='disabled')
                    button.click();score.wait_for(state='visible',timeout=8000)
                    r['expanded']=button.get_attribute('aria-expanded')=='true';r['rows']=table.get_attribute('data-total-rows');r['score_5_visible']=score.is_visible()
                    r['expanded_dtypes']=snapshot(fr)['visible_dtype'];r['rows_text']=table.locator('table').last.inner_text(timeout=3000)[:220]
                    r['raw_table_flags']={opt:table.get_attribute('data-show-'+opt) for opt in ('data-types','search','download','column-summaries')}
                    wrap.screenshot(path=str(out/'simpson-expanded.png'),animations='disabled');button.click()
                    r['closed_again']=button.get_attribute('aria-expanded')=='false'
                    r['guard_clean']=bool(r['starts_collapsed'] and r['expanded'] and r['rows']=='2' and r['score_5_visible'] and r['closed_again'] and not r['initial_dtypes'] and not r['expanded_dtypes'] and all(v=='false' for v in r['raw_table_flags'].values()))
                finally:
                    r['diagnostics']=failures;r['expanded_attribute_at_end']=button.get_attribute('aria-expanded')
                    wrap.screenshot(path=str(out/'simpson-last.png'),animations='disabled',timeout=5000)
                return 0 if r['guard_clean'] else 1
    except Exception as e:r['error']=redact(e);return 2
    finally:write(out/'quiet-validation.json',r);print('quiet guard:',r['guard_clean'],r.get('error',''),flush=True)
if __name__=='__main__':sys.exit(main())
