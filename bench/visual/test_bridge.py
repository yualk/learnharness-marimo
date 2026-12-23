"""Real Chromium, exact production iframe bridge, controlled DOMs; not a kernel or Electron test."""
import argparse
import re
from pathlib import Path

from playwright.sync_api import sync_playwright


def run(chromium=None, widget_js=None):
    source = (Path(__file__).resolve().parents[2] / "src/marimo-server.ts").read_text(encoding="utf-8")
    bridge = source.split("BRIDGE_HTML = preloads + r'''", 1)[1].split("'''", 1)[0]
    # Check source selectors, not CSSOM alone: the browser silently drops invalid rules.
    styles = re.search(r'<style[^>]*id="lh-widget-styles"[^>]*>(.*?)</style>', bridge, re.S)[1]
    selectors = [m[1].strip() for m in re.finditer(r'([^{}]+)\{\s*text-align:\s*center;\s*\}', styles)
                 if "marimo-anywidget" in m[1]]
    assert selectors, "missing embedded centering selector"
    selectors = [re.sub(r"/\*.*?\*/", "", s, flags=re.S).strip() for s in selectors]
    # CSS.supports(selector(...)) accepts one complex selector, not a comma-separated list.
    selectors = [s for rule in selectors for s in re.split(r",\s*(?=:host\()", rule)]
    heading = '<div class="marimo-cell"><h2 class="markdown">Choose a gain</h2></div>'
    toggle = """customElements.define('marimo-anywidget',class extends HTMLElement {
      connectedCallback(){const r=this.attachShadow({mode:'open'});const el=document.createElement('div');
        r.append(el);const state={choices:['Call','Put'],choice:'Call'};
        render({el,model:{get:k=>state[k],set:(k,v)=>state[k]=v,on:()=>{},save_changes:()=>{}}});}});"""
    # Optional: execute the publisher's exact 0.6.3 TangleChoice module instead of just its DOM contract.
    widget = (widget_js.read_text(encoding="utf-8").rsplit("export default", 1)[0] if widget_js else
              """function render({el}){const s=document.createElement('span');s.className='tangle-value';
              s.textContent='Call';s.onclick=()=>s.textContent='Put';el.append(s)}""")
    cases = {
        "text": ("", "", True),
        "aria": ("", '<div class="marimo-cell" aria-busy="true" style="height:0"></div>', False),
        "progress": ("", '<div class="marimo-cell"><div role="progressbar" class="loading">Loading…</div></div>', False),
        "pending": ("<script>customElements.define('marimo-anywidget',class extends HTMLElement{"
                    "connectedCallback(){const s=this.attachShadow({mode:'open'});"
                    "s.innerHTML='<style>.future{color:red}</style><span hidden>Hidden</span>'}})</script>",
                    '<marimo-anywidget style="display:block;height:40px"></marimo-anywidget>', False),
        "choice": ("<script>" + widget + toggle + "</script>", '<marimo-anywidget></marimo-anywidget>', True),
    }
    with sync_playwright() as pw, pw.chromium.launch(executable_path=chromium) as browser:
        ctx = browser.new_context(offline=True, service_workers="block")
        page = ctx.new_page()
        external = []
        ctx.on("request", lambda r: external.append(r.url) if r.url.startswith(("http:", "https:")) else None)
        page.set_content("""<script>window.events={};addEventListener('message',e=>{const f=Array.from(
            document.querySelectorAll('iframe')).find(f=>f.contentWindow===e.source);
            if(f)(events[f.id]??=[]).push(e.data.type)})</script>""")
        for selector in selectors:
            assert page.evaluate("s=>CSS.supports('selector('+s+')')", selector), selector
        for key, (setup, body, _) in cases.items():
            page.evaluate("""([id,html])=>{const f=document.createElement('iframe'); f.id=id;
                f.srcdoc=html; document.body.append(f)}""",
                          [key, setup + '<div id="App">' + heading + body + "</div>" + bridge])
        page.wait_for_function("() => ['text','choice'].every(id=>events[id]?.includes('lh-marimo-settled'))",
                               timeout=5000)
        # Exercise the 250ms quiet window in the negatives too; don't confuse an unstarted frame with success.
        page.wait_for_function("() => ['aria','progress','pending'].every(id=>events[id]?.includes('lh-marimo-painted'))",
                               timeout=5000)
        page.wait_for_timeout(650)
        for key, (_, _, expect) in cases.items():
            events = page.evaluate("k=>events[k]", key)
            assert "lh-marimo-ready" in events and "lh-marimo-error" not in events, (key, events)
            assert events.count("lh-marimo-settled") == int(expect), (key, events)
        q = page.frame_locator("#choice").locator(".tangle-value")
        assert q.inner_text() == "Call"
        q.click()
        assert q.inner_text() == "Put"
        assert not external, external
        ctx.close()
    print("PASS: exact bridge; positive text and working span widget, blocked explicit busy, visible progress,"
          " and empty/hidden shadow output; widget centering selectors parsed; no HTTP/HTTPS requests;"
          " choice=" + ("provided module" if widget_js else "synthetic contract"))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--chromium")
    cli.add_argument("--tangle-choice-js", type=Path, help="optional path to installed wigglystuff/static/tangle-choice.js")
    args = cli.parse_args()
    run(args.chromium, args.tangle_choice_js)
