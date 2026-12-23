"""Run fail-closed preflight on a real Chromium page; no marimo or candidate needed."""
import argparse, sys
from playwright.sync_api import sync_playwright
import run as evaluator
from run import audit, probe, prove_interaction

def run(executable):
    with sync_playwright() as p,p.chromium.launch(executable_path=executable) as b:
        page=b.new_page(viewport={'width':360,'height':900})
        def screen(body):
            page.set_content('<style>html,body{background:#fff;color:#171717;margin:0;font:16px system-ui}</style><main>'+body+'</main>')
            return audit(page,'main',None,360)
        clean=screen('<p>Reference: 2 metres</p>')
        assert not clean['issues'] and not clean['unknown'] and clean['tested']==1,clean
        assert clean==screen('<p>Reference: 2 metres</p>'),'A/A not deterministic'
        assert any('contrast' in e for e in screen('<p style="color:#ccc">Hard to read</p>')['issues'])
        assert any('clip' in e or 'overflow' in e for e in screen('<div style="width:20px;overflow:hidden;white-space:nowrap">Long units of measurement</div>')['issues'])
        assert any('overlap' in e for e in screen('<div style="position:absolute" data-bench-collision>Current</div><div style="position:absolute" data-bench-collision>Reference</div>')['issues'])
        assert screen('<p style="opacity:.05">Dimmed label</p>')['unknown'],'alpha must not falsely pass'
        # Wrong or stale answer, fake paint and disabled control must not reach the visual judge.
        evaluator.TIMEOUT=350
        page.set_default_timeout(350)
        case=dict(expected=['2 m','3 m'],mark='output[data-level]',action=dict(role='checkbox',name='Gain',key='Space'),plot_check=dict(selector='output',attr='data-level',initial='2',changed='3'))
        def stimulus(checked='2',result='2 m',control='',mark=True):
            html=(f"""<label><input type="checkbox" {control} onchange="let v=this.checked?3:2;let o=document.querySelector('output');o.textContent=v+' m';o.dataset.level=v">Gain</label>"""
                  + (f'<output data-level="{checked}">{result}</output>' if mark else f'<span>{result}</span><div class=skeleton></div>'))
            screen(html)
        def rejected(fn):
            try:return bool(fn())
            except Exception:return True
        stimulus();assert not probe(page,case,0);assert not prove_interaction(page,case)[1]
        stimulus(result='4 m');assert rejected(lambda:probe(page,case,0))
        stimulus(checked='4');assert rejected(lambda:probe(page,case,0))
        stimulus(mark=False);assert rejected(lambda:probe(page,case,0))
        stimulus(control='disabled');assert not page.get_by_role('checkbox').is_enabled();assert rejected(lambda:prove_interaction(page,case)[1])
        print('PASS: positive control, A/A, text contrast, clipped units, overlap, opacity unresolved, wrong value, skeleton, inert input')
if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--chromium');run(parser.parse_args().chromium)
