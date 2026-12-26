import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DEFAULT_ML_PACKAGES, DEFAULT_SETTINGS, MAX_CODE_BYTES, normalizePackageList,
  type PluginSettings, type RuntimeStatus, type ValidationResult } from "./contract.ts";

import { processState, system32, type ActivationLease } from "./storage/claims.ts";
import { OWNER_SHUTDOWN_PY, VALIDATOR_CLEANUP_PY } from "./runtime/owner-shutdown.ts";
import { HOST_POLICY_PY, KERNEL_STARTUP_PY } from "./runtime/host-policy.ts";
import { OFFLINE_ASSETS_PY, OFFLINE_PY } from "./runtime/offline.ts";
import { VALIDATOR_RUNNER_PY } from "./runtime/validator-runner.ts";
import { NORMALIZER_PY } from "./source/normalizer.ts";
import { childEnvironment, envPython, readEnvPointer, writeEnvPointer, type EnvPointer } from "./runtime/environment.ts";

const sensitive = /API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|^AWS_|^OPENAI_|^ANTHROPIC_|^GEMINI_|^GH_|^GITHUB_|^AZURE_/i;

function canonicalPackage(name: string) {
  return name.trim().toLowerCase().replace(/[-_.]+/g, "-");
}

const HOST = String.raw`import ast, asyncio, atexit, hashlib, hmac, json, os, re, signal, subprocess, sys, tempfile, threading, time
import secrets
from contextlib import ExitStack
from importlib.metadata import distributions
from pathlib import Path
${OFFLINE_PY}
import marimo, uvicorn
from marimo._ast.parse import parse_notebook
from marimo._lint.linter import Linter
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

SECRET = os.environ.pop('LH_MARIMO_SECRET')
CAP_PATH = '/r/' + os.environ.pop('LH_MARIMO_CAPABILITY')
MAX_SOURCE_BYTES = ${MAX_CODE_BYTES}
${HOST_POLICY_PY}
${NORMALIZER_PY}
SENSITIVE = re.compile(r'${sensitive.source}', re.I)

# Reactive reruns can retire a virtual file before the browser finishes fetching it.
try:
    from marimo._runtime.virtual_file.storage import InMemoryStorage as _LHVirtualStorage
    _orig_vf_store = _LHVirtualStorage.store
    _orig_vf_remove = _LHVirtualStorage.remove
    MAX_PENDING_MEDIA = 32
    MAX_PENDING_MEDIA_BYTES = 16 * 1024 * 1024
    _vf_media_extensions = ('.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.wav', '.mp3', '.ogg')
    _vf_pending = {}
    _vf_media = {}
    _vf_changed = threading.Condition(threading.Lock())

    def _vf_queue(key):
        return _vf_media if key.endswith(_vf_media_extensions) else _vf_pending

    def _evict_oldest(queue):
        token = next(iter(queue))
        _, storage, buf = queue.pop(token)
        if storage._storage.get(token[1]) is buf:
            _orig_vf_remove(storage, token[1])
        return len(buf)

    def _evict_files():
        with _vf_changed:
            while True:
                if not _vf_pending and not _vf_media:
                    _vf_changed.wait()
                    continue
                # Each TTL has its own deadline-ordered queue; compare both heads.
                queue = min((q for q in (_vf_pending, _vf_media) if q),
                            key=lambda q: next(iter(q.values()))[0])
                remaining = next(iter(queue.values()))[0] - time.monotonic()
                if remaining > 0:
                    _vf_changed.wait(remaining)
                else:
                    _evict_oldest(queue)

    def _lh_vf_store(self, key, buffer):
        with _vf_changed:
            _vf_queue(key).pop((id(self), key), None)
            return _orig_vf_store(self, key, buffer)

    def _lh_deferred_vf_remove(self, key):
        with _vf_changed:
            queue = _vf_queue(key)
            if key not in self._storage or (queue is _vf_pending and not key.endswith(('.js', '.css'))):
                return _orig_vf_remove(self, key)
            token = (id(self), key)
            queue.pop(token, None)
            ttl = 5 if queue is _vf_media else 15
            queue[token] = (time.monotonic() + ttl, self, self._storage[key])
            if queue is _vf_media:
                total = sum(len(entry[2]) for entry in queue.values())
                while len(queue) > MAX_PENDING_MEDIA or total > MAX_PENDING_MEDIA_BYTES:
                    total -= _evict_oldest(queue)
            if len(queue) == 1:
                _vf_changed.notify()

    def _lh_vf_shutdown(self, keys=None):
        with _vf_changed:
            for key in list(self._storage if keys is None else keys):
                _vf_queue(key).pop((id(self), key), None)
                _orig_vf_remove(self, key)
            _vf_changed.notify()

    threading.Thread(target=_evict_files, daemon=True).start()
    _LHVirtualStorage.store = _lh_vf_store
    _LHVirtualStorage.remove = _lh_deferred_vf_remove
    _LHVirtualStorage.shutdown = _lh_vf_shutdown
except Exception as _vf_err:
    sys.stderr.write(f'[lh-marimo] virtual-file grace patch skipped: {_vf_err}\n')

try:
    from wigglystuff import TangleLatex as _LHTangleLatex
    _tangle_esm = str(getattr(_LHTangleLatex, '_esm', ''))
    _tangle_old = """  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      model.save_changes();
    }, 50);
  }"""
    _tangle_new = """  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      model.save_changes();
    }, 35);
  }"""
    # Show "a - 6b" when b is negative, not "a + -6b". A squared number keeps its own sign.
    _tangle_sign = """          parameterTex(name),
        )"""
    _tangle_signed = _tangle_sign + r"""
        .replace(/([\w)}\]]\s*)([+-])(\s*(?:\\[,;:!]\s*)*(?:\\textcolor\{[^{}]*\}\{\s*)?\\htmlData\{tangle-param=[\w-]+\}\{)-([^{}]*\})(?!\s*\}?\s*\^)/g,
          (_, before, sign, open, rest) => before + (sign === "+" ? "-" : "+") + open + rest)"""
    for _old, _new in ((_tangle_old, _tangle_new), (_tangle_sign, _tangle_signed)):
        if _tangle_esm.count(_old) == 1:
            _tangle_esm = _tangle_esm.replace(_old, _new)
        else:
            sys.stderr.write('[lh-marimo] TangleLatex patch did not match\n')
    _LHTangleLatex._esm = _tangle_esm
except Exception:
    pass

try:
    from wigglystuff import HeatmapSelect as _LHHeatmap
    _hm_raw = getattr(_LHHeatmap, '_esm', '')
    _hm_esm = _hm_raw.read_text(encoding='utf-8') if isinstance(_hm_raw, Path) else str(_hm_raw)
    # Draw smaller cells when the card is narrow. Labels stay full size and pointer math stays unscaled.
    _hm_edits = (
        ('  function gridWidth() {', """  let fit = 1;
  const cellSize = name => model.get(name) * fit;
  function refit() {
    fit = 1;
    draw();
    const room = el.clientWidth;
    if (!room || totalWidth() <= room) return;
    fit = Math.max(0.2, (room - MARGIN.left - MARGIN.right) / gridWidth());
    draw();
  }

  function gridWidth() {"""),
        ('  // === EVENT BINDING ===', """  window.addEventListener("resize", refit);
  const mounted = new ResizeObserver(() => { if (el.clientWidth) { mounted.disconnect(); refit(); } });
  mounted.observe(el);

  // === EVENT BINDING ==="""),
        ('    window.removeEventListener("mouseup", handleUp);', """    window.removeEventListener("mouseup", handleUp);
    window.removeEventListener("resize", refit);
    mounted.disconnect();"""),
    )
    if all(_hm_esm.count(old) == 1 for old, _ in _hm_edits):
        _hm_esm = re.sub(r'model\.get\("(cell_(?:width|height))"\)', r'cellSize("\1")', _hm_esm)
        for _hm_old, _hm_new in _hm_edits:
            _hm_esm = _hm_esm.replace(_hm_old, _hm_new, 1)
        _LHHeatmap._esm = _hm_esm
    else:
        sys.stderr.write('[lh-marimo] HeatmapSelect scaling patch did not match\n')
except Exception:
    pass

try:
    from wigglystuff import ThreeWidget as _LHThree
    _tw_raw = getattr(_LHThree, '_esm', '')
    _tw_esm = _tw_raw.read_text(encoding='utf-8') if isinstance(_tw_raw, Path) else str(_tw_raw)
    # Shrink the scene to a narrow card instead of cropping it.
    _tw_old = 'function vt(){let T=i.get("width"),'
    if _tw_esm.count(_tw_old) == 1:
        _LHThree._esm = _tw_esm.replace(_tw_old, 'let lhWidth=0;new ResizeObserver(()=>{let w=t.clientWidth;if(!lhWidth)t.dispatchEvent(new CustomEvent("lh-scene",{bubbles:true,composed:true}));if(w&&w!==lhWidth){lhWidth=w;vt()}}).observe(t);t.addEventListener("lh-view-reset",()=>bt());function vt(){let T=Math.min(i.get("width"),t.clientWidth||1/0),', 1)
    else:
        sys.stderr.write('[lh-marimo] ThreeWidget scaling patch did not match\n')
except Exception:
    pass

try:
    from wigglystuff import ChartPuck as _LHChartPuck
    _puck_make = _LHChartPuck.from_callback.__func__

    def _lh_puck(cls, draw_fn, *args, **kwargs):
        """Draw on the card in its own theme instead of on a white sheet."""
        import marimo as mo
        dark = (mo.query_params().get('theme') or mo.app_meta().theme) == 'dark'
        ink, axis, line, pink = ('#F1F5F9', '#B4BAC4', '#94A3B8', '#F472B6') if dark else ('#18181B', '#52525B', '#626A73', '#BE185D')
        kwargs.setdefault('puck_color', pink)

        def draw(ax, puck):
            ax.figure.set_facecolor('none')
            ax.set_facecolor('none')
            ax.tick_params(colors=axis)
            for spine in ax.spines.values():
                spine.set_color(line)
            draw_fn(ax, puck)
            for text in (ax.title, ax.xaxis.label, ax.yaxis.label, *ax.texts):
                if text.get_color() in ('black', 'k'):
                    text.set_color(ink)
        return _puck_make(cls, draw, *args, **kwargs)

    _LHChartPuck.from_callback = classmethod(_lh_puck)
    # Draw sharply on dense screens, and shrink to a narrow card instead of being cropped.
    import wigglystuff.chart_puck as _puck_module
    _pk_raw = _LHChartPuck._esm
    _pk_esm = _pk_raw.read_text(encoding='utf-8') if isinstance(_pk_raw, Path) else str(_pk_raw)
    _pk_edits = (
        ('canvas.width = model.get("width");', 'const W = model.get("width"), H = model.get("height");canvas.width = W * 2;'),
        ('canvas.height = model.get("height");', 'canvas.height = H * 2;canvas.style.width = W + "px";canvas.style.height = "auto";canvas.style.maxWidth = container.style.maxWidth = "100%";'),
        ('const ctx = canvas.getContext("2d");', 'const ctx = canvas.getContext("2d");ctx.scale(2, 2);'),
        ('ctx.drawImage(chartImage, 0, 0);', 'ctx.drawImage(chartImage, 0, 0, W, H);'),
        ('x: event.clientX - rect.left,', 'x: (event.clientX - rect.left) * W / rect.width,'),
        ('y: event.clientY - rect.top,', 'y: (event.clientY - rect.top) * W / rect.width,'),
    )
    _pk_touch = re.compile(r'coords = \{\s*x: event\.touches\[0\]\.clientX[^}]*\};')
    if all(_pk_esm.count(old) == 1 for old, _ in _pk_edits) and len(_pk_touch.findall(_pk_esm)) == 2:
        for _pk_old, _pk_new in _pk_edits:
            _pk_esm = _pk_esm.replace(_pk_old, _pk_new)
        _LHChartPuck._esm = _pk_touch.sub('coords = getCanvasCoords(event.touches[0]);', _pk_esm)

        def _sharp_png(fig):
            import base64, io
            buf = io.BytesIO()
            fig.savefig(buf, format='png', dpi=fig.dpi * 2, pil_kwargs={'compress_level': 1})
            return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()
        _puck_module.fig_to_base64 = _sharp_png
    else:
        sys.stderr.write('[lh-marimo] ChartPuck scaling patch did not match\n')
except Exception as _puck_err:
    sys.stderr.write(f'[lh-marimo] ChartPuck theme patch skipped: {_puck_err}\n')
try:
    from wigglystuff import SplineDraw as _LHSplineDraw
    _sd_raw = getattr(_LHSplineDraw, '_esm', '')
    _sd_esm = _sd_raw.read_text(encoding='utf-8') if isinstance(_sd_raw, Path) else str(_sd_raw)
    _sd_patched = _sd_esm.replace(
        ',z.style("fill",E)', ',z&&z.style("fill",E)', 1
    ).replace(
        ',z.attr("r",Number(b.value)*_()),x&&x.length>0&&H(),O()}let z=w.append("circle")',
        ';if(!z)return;z.attr("r",Number(b.value)*_()),x&&x.length>0&&H(),O()}var z=w.append("circle")', 1
    )
    if _sd_patched != _sd_esm:
        _LHSplineDraw._esm = _sd_patched
except Exception:
    pass

try:
    from wigglystuff import CircularSlider as _LHCircularSlider, CircularRangeSlider as _LHCircularRangeSlider
    for _cs_cls in (_LHCircularSlider, _LHCircularRangeSlider):
        _cs_raw = getattr(_cs_cls, '_esm', '')
        _cs_esm = _cs_raw.read_text(encoding='utf-8') if isinstance(_cs_raw, Path) else str(_cs_raw)
        _cs_old = """  function setSingleFromFraction(fraction) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const raw = fractionToValue(fraction);
    model.set("value", snap(raw, start, stop, step));
    model.save_changes();
  }

  function setRangeFromFraction(which, fraction) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const raw = fractionToValue(fraction);
    const snapped = snap(raw, start, stop, step);
    const current = model.get("value");
    let lo = current[0];
    let hi = current[1];
    if (which === "low") lo = snapped;
    else hi = snapped;
    model.set("value", [lo, hi]);
    model.save_changes();
  }"""
        _cs_new = """  let saveTimer = null;
  let pendingSave = false;
  let lastSave = 0;
  function scheduleSave(immediate = false) {
    if (immediate) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      pendingSave = false;
      lastSave = performance.now();
      model.save_changes();
      return;
    }
    const now = performance.now();
    const wait = 55 - (now - lastSave);
    if (wait <= 0) {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      pendingSave = false;
      lastSave = now;
      model.save_changes();
    } else {
      pendingSave = true;
      if (!saveTimer) {
        saveTimer = setTimeout(() => {
          saveTimer = null;
          if (!pendingSave) return;
          pendingSave = false;
          lastSave = performance.now();
          model.save_changes();
        }, wait);
      }
    }
  }

  function setSingleFromFraction(fraction, immediate = false) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const next = snap(fractionToValue(fraction), start, stop, step);
    if (next === model.get("value")) return;
    model.set("value", next);
    scheduleSave(immediate);
  }

  function setRangeFromFraction(which, fraction, immediate = false) {
    const start = model.get("start");
    const stop = model.get("stop");
    const step = model.get("step");
    const snapped = snap(fractionToValue(fraction), start, stop, step);
    const current = model.get("value");
    let lo = current[0];
    let hi = current[1];
    if (which === "low") lo = snapped;
    else hi = snapped;
    if (lo === current[0] && hi === current[1]) return;
    model.set("value", [lo, hi]);
    scheduleSave(immediate);
  }"""
        if _cs_old in _cs_esm:
            _cs_patched = (
                _cs_esm.replace(_cs_old, _cs_new, 1)
                .replace("setSingleFromFraction(fraction);", "setSingleFromFraction(fraction, true);", 1)
                .replace(
                    "      model.set(\"value\", [newLow, newHigh]);\n      model.save_changes();",
                    "      model.set(\"value\", [newLow, newHigh]);\n      scheduleSave(false);",
                    1,
                )
                .replace(
                    "  function endDrag() {\n    dragging = null;\n    translateState = null;\n  }",
                    "  function endDrag() {\n    if (pendingSave) scheduleSave(true);\n    dragging = null;\n    translateState = null;\n  }",
                    1,
                )
                .replace(
                    "  return () => {\n    window.removeEventListener(\"mousemove\", moveDrag);",
                    "  return () => {\n    if (saveTimer) clearTimeout(saveTimer);\n    window.removeEventListener(\"mousemove\", moveDrag);",
                    1,
                )
            )
            _cs_cls._esm = _cs_patched
except Exception:
    pass

_asset_tag = f"{marimo.__version__}-{secrets.token_hex(6)}"
asset_root = f'/lh-assets/marimo-{_asset_tag}'
MATH_ROOT = f'/lh-assets/math-{_asset_tag}'
${OFFLINE_ASSETS_PY}
static_dir = Path(marimo.__file__).parent / '_static'

BRIDGE_HTML = r'''<style>
:root {
  color-scheme: light; -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
  --content-width: 100% !important; --content-width-medium: 100% !important;
  --lh-bg: #fcfcfa; --lh-fg: #18181b; --lh-muted: #f1f2f3; --lh-muted-fg: #52525b;
  --lh-border: #d8dadd; --lh-tangle: #1d4ed8; --lh-tangle-border: rgba(29,78,216,0.5);
  --lh-body: var(--lh-sans, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif);
}
:root.dark {
  color-scheme: dark; --lh-bg: #141414; --lh-fg: #e8eaed; --lh-muted: #222428; --lh-muted-fg: #b4bac4;
  --lh-border: #393c41; --lh-tangle: #60a5fa; --lh-tangle-border: rgba(96,165,250,0.55);
}
.lh-embed .marimo-watermark,
.lh-embed #marimo-footer,
.lh-embed [data-testid="marimo-logo"],
.lh-embed [data-testid="marimo-badge"],
.lh-embed [data-testid="notebook-actions-dropdown"],
.lh-embed [data-testid="app-config-button"],
.lh-embed [aria-label="App menu"] { display: none !important; }
.vega-actions-wrapper, .vega-actions, details[title="Click to view actions"] { display: none !important; }
html.lh-embed, .lh-embed body, .lh-embed #root, .lh-embed #App {
  background: var(--lh-bg) !important; color: var(--lh-fg) !important;
  font-family: var(--lh-body); font-variant-numeric: tabular-nums;
}
.lh-embed, .lh-embed * { scrollbar-width: thin; scrollbar-color: var(--lh-border) transparent; }
.lh-embed #App { padding: 0.9rem 1.25rem 1rem !important; max-width: 100% !important; }
/* The bridge narrows the stage to what square charts can fill, so the lesson stays centered. */
.lh-embed #App > div { width: 100% !important; max-width: var(--lh-stage, 100%) !important; margin-inline: auto !important; padding: 0 !important; min-width: 0; }
.lh-embed #App > div > .pb-24 { padding-bottom: 0 !important; }
.lh-embed #App .marimo-cell { background: transparent !important; }
.lh-embed #App :is(.markdown, p, li, h1, h2, h3) { font-family: var(--lh-body); color: inherit; }
.lh-embed #App :is(h1, h2, h3) { font-weight: 600; letter-spacing: -0.02em; line-height: 1.25; text-wrap: balance; }
.lh-embed #App h1 { font-size: 1.4rem; }
.lh-embed #App h2 { font-size: 1.18rem; }
.lh-embed #App h3 { font-size: 1.04rem; }
.lh-embed #App :is(h1, h2, h3):first-child { margin-top: 0; }
.lh-embed #App :is(h1, h2, h3):last-child { margin-bottom: 0; }
.lh-embed #App :is(p, li) { line-height: 1.62; max-inline-size: 74ch; text-wrap: pretty; }
.lh-embed #App :is(code, pre) { font-family: var(--lh-mono, ui-monospace, Consolas, monospace); }
.lh-embed #App :not(pre) > code { background: var(--lh-muted); color: var(--lh-fg); padding: 0.1em 0.3em; border-radius: 0.25em; font-size: 0.9em; }
.lh-embed .katex, marimo-tex { color: inherit; }
.lh-embed .katex-display, marimo-tex .katex-display {
  margin: 0.45rem 0 0.65rem !important;
  padding: 0.2rem 0 !important;
  background: transparent !important;
  border: 0 !important;
  overflow: visible !important;
}
.lh-embed .katex-display .katex, marimo-tex .katex-display .katex {
  font-size: 1.85rem !important;
}
.lh-embed [data-lh-pane="left"] marimo-ui-element:has(> marimo-slider),
.lh-embed [data-lh-pane="left"] marimo-slider {
  display: block !important; width: 100% !important;
}
.lh-embed #vg-tooltip-element { background: var(--lh-bg); color: var(--lh-fg); border-color: var(--lh-border); font-family: var(--lh-body); }
.lh-embed #vg-tooltip-element td.key { color: var(--lh-muted-fg); }
.lh-embed marimo-button[data-kind*="neutral"] button,
.lh-embed button[data-kind*="neutral"] { background: var(--lh-muted) !important; color: var(--lh-fg) !important; border-color: var(--lh-border) !important; box-shadow: none !important; }
.lh-embed marimo-button[data-kind*="neutral"] button:hover,
.lh-embed button[data-kind*="neutral"]:hover { background: color-mix(in srgb, var(--lh-muted), var(--lh-fg) 8%) !important; }
.lh-embed .output-area { overflow-x: auto; }
.lh-embed .output-area:has(marimo-tex, .katex-display) { overflow: visible !important; }
/* Let equal-width row items shrink, so their equations fit and their text wraps. */
.lh-embed [style*="flex: 1 1 0%"][style*="min-width: 0px"] > [style*="flex-flow: column"] { min-width: 0; }
@media (min-width: 820px) {
  .lh-embed #App .flex.flex-col:has(> .marimo-cell [data-lh-pane="left"]):has(> .marimo-cell [data-lh-pane="right"]) {
    display: grid !important;
    grid-template-columns: minmax(min-content, max-content) minmax(0, 1fr);
    column-gap: clamp(1.25rem, 2vw, 2rem);
    row-gap: 0.6rem;
    align-items: start !important;
  }
  .lh-embed #App .flex.flex-col:has(> .marimo-cell [data-lh-pane="left"]):has(> .marimo-cell [data-lh-pane="right"]) > .marimo-cell:not(:has(.output-area *)) {
    display: none !important;
  }
  .lh-embed #App .flex.flex-col:has(> .marimo-cell [data-lh-pane="left"]):has(> .marimo-cell [data-lh-pane="right"]) > .marimo-cell {
    grid-column: 1 / -1;
    min-width: 0;
  }
  .lh-embed #App .flex.flex-col:has(> .marimo-cell [data-lh-pane="left"]):has(> .marimo-cell [data-lh-pane="right"]) > .marimo-cell:has([data-lh-pane="left"]) {
    grid-column: 1;
    width: auto;
    max-width: 100%;
    padding-top: 0.2rem;
  }
  .lh-embed #App .flex.flex-col:has(> .marimo-cell [data-lh-pane="left"]):has(> .marimo-cell [data-lh-pane="right"]) > .marimo-cell:has([data-lh-pane="right"]) {
    grid-column: 2;
    min-width: 0;
  }
}
/* Between phone and paired layouts, use the row beside short controls before pushing results down. */
@media (min-width: 480px) and (max-width: 819px) {
  .lh-embed [data-lh-pane="left"] { width: 100% !important; }
  .lh-embed [data-lh-pane="left"]:not([style*="lh-board"]) > [style*="flex-flow: column"] {
    flex-flow: row wrap !important; align-items: center !important; column-gap: 1.5rem !important;
  }
  .lh-embed [data-lh-pane="left"]:not([style*="lh-board"]) > [style*="flex-flow: column"] > * { flex: 0 1 auto; min-width: 0; }
  .lh-embed [data-lh-pane="left"]:not([style*="lh-board"]) > [style*="flex-flow: column"] > :is(
    :has(> marimo-slider, > marimo-range-slider, > marimo-number, > marimo-dropdown, > marimo-radio), .markdown, [style*="display: flex"]) {
    display: block; flex: 1 1 14rem !important;
  }
  .lh-embed [data-lh-pane="left"]:not([style*="lh-board"]) > [style*="flex-flow: column"] > [style*="display: flex"] { display: flex !important; }
}
/* On a phone a formula beside another control would be cut off, so the row wraps. */
/* A formula and its dial are one set of controls: keep them together in the middle, like a formula on its own. */
@media (min-width: 561px) { .lh-embed :is([style*="flex-flow: row"], [style*="flex-flow: wrap"]):has(marimo-anywidget, marimo-matrix):not(:has(marimo-plotly, canvas, img)) { justify-content: center !important; column-gap: 4.5rem !important; } }
@media (max-width: 560px) { .lh-embed [style*="flex-flow: row"]:has(> marimo-ui-element > marimo-anywidget) { flex-wrap: wrap !important; justify-content: center !important; } }
/* Buttons keep their words on one line and move to the next row instead. */
.lh-embed [style*="flex-flow: row"]:has(> marimo-ui-element > marimo-button) { flex-wrap: wrap !important; }
.lh-embed marimo-ui-element:has(> marimo-button) { flex: 0 0 auto; }
/* Beside charts, a canvas keeps its own controls underneath. In a row they would squeeze the charts into a strip. */
@media (min-width: 820px) { .lh-embed [data-lh-pane="left"] > :is([style*="flex-flow: row"], [style*="flex-flow: wrap"]):has(> marimo-ui-element > marimo-anywidget) { flex-flow: column nowrap !important; align-items: flex-start !important; justify-content: flex-start !important; gap: 1rem !important; } }
/* A draggable map needs the full width once panes stack. */
@media (max-width: 819px) { .lh-embed [data-lh-pane="left"][style*="lh-board"] { width: 100% !important; } }
html.lh-inline { min-height: 0 !important; height: auto !important; overflow-y: auto !important; scrollbar-gutter: stable; }
html.lh-inline body,
html.lh-inline body[data-scroll-locked],
html.lh-inline #root,
html.lh-inline #App { min-height: 0 !important; height: auto !important; overflow: visible !important; margin-right: 0 !important; padding-right: 0 !important; }
html.lh-inline body[data-scroll-locked] { position: static !important; }
</style><style id="lh-widget-styles">
/* Marimo redeclares its palette inside .marimo, including in open shadow roots. */
html.lh-embed, .lh-embed body, .lh-embed .marimo, :host, :host .marimo {
  --background: var(--lh-bg) !important; --foreground: var(--lh-fg) !important;
  --card: var(--lh-bg) !important; --card-foreground: var(--lh-fg) !important;
  --popover: var(--lh-bg) !important; --popover-foreground: var(--lh-fg) !important;
  --muted: var(--lh-muted) !important; --muted-foreground: var(--lh-muted-fg) !important;
  --accent: color-mix(in srgb, var(--lh-muted), var(--lh-fg) 10%) !important;
  --accent-foreground: var(--lh-fg) !important;
  --primary: var(--lh-tangle) !important; --primary-foreground: var(--lh-bg) !important;
  --secondary: var(--lh-muted) !important; --secondary-foreground: var(--lh-fg) !important;
  --border: var(--lh-border) !important; --input: var(--lh-border) !important;
  --sage-1: var(--lh-bg); --sage-2: var(--lh-muted); --sage-3: var(--lh-muted);
  --sage-4: color-mix(in srgb, var(--lh-muted), var(--lh-border) 35%);
  --sage-5: color-mix(in srgb, var(--lh-muted), var(--lh-border) 65%);
  --sage-6: var(--lh-border); --sage-7: var(--lh-border);
  --sage-8: color-mix(in srgb, var(--lh-border), var(--lh-muted-fg) 45%);
  --sage-9: color-mix(in srgb, var(--lh-border), var(--lh-muted-fg) 70%);
  --sage-10: var(--lh-muted-fg); --sage-11: var(--lh-muted-fg); --sage-12: var(--lh-fg);
}
:is(marimo-stat, marimo-callout-output, marimo-image-comparison, marimo-matrix, marimo-table, marimo-anywidget),
:is(.latex-tangle__stage, .latex-tangle__formula, .formula-animation__stage,
    .formula-animation__slot, .formula-animation__formula, .formula-animation__controls, .circular-slider-wrapper,
    .griddraw, .gd-toolbar, .heatmap-select, .admonition, audio, img-comparison-slider),
:is([style*="flex-direction: row"], [style*="flex-direction:row"]) > :not(.latex-tangle, .formula-animation) {
  min-width: 0 !important; max-width: 100%; box-sizing: border-box;
}
/* Marimo serializes hstack as flex-flow: wrap; an SVG's old width must not set the next flex minimum,
   while wrapping plot rows keep a 22.5rem floor so paired charts wrap cleanly instead of crushing titles. */
:is([style*="flex-flow: wrap"], [style*="flex-direction: row"]) > :is(div:has(> marimo-ui-element > marimo-plotly), marimo-ui-element:has(> marimo-plotly)) {
  min-width: 0; max-width: 100%; flex: 1 1 0;
  @media (max-width: 640px) { flex: 1 1 100% !important; }
}
:is([style*="flex-flow: wrap"], [style*="flex-wrap: wrap"]) > :is(div:has(> marimo-ui-element > marimo-plotly), marimo-ui-element:has(> marimo-plotly)) {
  min-width: min(100%, 22.5rem) !important;
}
@media (max-width: 640px) {
  [style*="flex-direction: row"]:has(> div > marimo-ui-element > marimo-plotly, > marimo-ui-element > marimo-plotly) { flex-wrap: wrap !important; }
}
marimo-plotly { display: block !important; width: 100%; min-width: 0; container-type: inline-size; }
marimo-plotly.lh-single-plot { max-width: 100%; }
marimo-plotly.lh-managed {
  height: var(--lh-plot-height) !important; min-height: var(--lh-plot-height) !important; flex-shrink: 0;
}
:host(marimo-plotly.lh-managed) .js-plotly-plot,
:host(marimo-plotly.lh-managed) .plot-container,
:host(marimo-plotly.lh-managed) .svg-container { height: var(--lh-plot-height) !important; }
:host(marimo-plotly.lh-square-center) .js-plotly-plot { margin-inline: auto !important; }
marimo-plotly { position: relative; }
.lh-view { position: absolute; inset: 0 0 auto auto; z-index: 30; display: flex; gap: 2px; opacity: .6; transition: opacity 120ms ease; }
/* A slider's play button. */
.lh-play {
  display: inline-grid; flex: none; place-items: center; vertical-align: middle; width: 1.5rem; height: 1.5rem; margin: -.25rem 0; padding: 0;
  border: 0; border-radius: 50%; background: transparent; color: var(--lh-muted-fg); cursor: pointer;
}
.lh-play:hover, .lh-play[aria-pressed="true"] { background: var(--lh-muted); color: var(--lh-fg); }
.lh-play:focus-visible { outline: 2px solid var(--lh-tangle); outline-offset: 1px; }
.lh-play svg { width: .8rem; height: .8rem; fill: currentColor; }
.three-widget-container > .lh-view { inset: .4rem .4rem auto auto; }
.lh-view:is(:hover, :focus-within) { opacity: 1; }
.lh-view button {
  display: grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0; border: 0; border-radius: .375rem; cursor: pointer;
  background: color-mix(in srgb, var(--lh-muted) 82%, transparent); color: var(--lh-fg);
}
.lh-view button:hover { background: var(--lh-border); }
.lh-view button:focus-visible { outline: 2px solid var(--lh-tangle); outline-offset: 1px; }
.lh-view svg { width: 1rem; height: 1rem; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.dd-scatter-container {
  --dd-bg-color: transparent !important;
  --dd-svg-bg: color-mix(in srgb, var(--lh-muted) 45%, var(--lh-bg)) !important;
  --dd-text-color: var(--lh-fg) !important;
  --dd-border-color: var(--lh-border) !important;
  --dd-svg-border: 1px solid var(--lh-border) !important;
  --dd-svg-border-radius: 0.5rem !important;
  --dd-input-bg: color-mix(in srgb, var(--lh-fg) 24%, transparent) !important;
  padding: 0 !important;
}
.dd-scatter-container .dd-scatter-controls { flex-direction: row !important; }
.dd-scatter-container input[type="range"] {
  -webkit-appearance: none !important; appearance: none !important;
  height: 6px !important; border-radius: 999px !important;
  background: color-mix(in srgb, var(--lh-fg) 26%, transparent) !important;
  border: 1px solid color-mix(in srgb, var(--lh-fg) 18%, transparent) !important;
  cursor: pointer;
}
.dd-scatter-container input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none !important; appearance: none !important;
  width: 14px !important; height: 14px !important; border-radius: 50% !important;
  background: var(--lh-tangle) !important; border: 2px solid var(--lh-bg) !important;
  box-shadow: 0 0 0 1px var(--lh-tangle) !important;
}
.pc-wrapper, .pc-wrapper .hip_thm--dark, .pc-wrapper .hip_thm--light {
  --pc-bg: var(--lh-bg) !important; --pc-bg-secondary: var(--lh-muted) !important;
  --pc-border: var(--lh-border) !important; --pc-text: var(--lh-fg) !important;
  --pc-text-muted: var(--lh-muted-fg) !important; --pc-focus: var(--lh-tangle) !important;
  background: transparent !important; color: var(--lh-fg) !important;
}
/* HiPlot paints the data on two canvases; the SVG owns labels and brush hit targets. */
.pc-wrapper .pplot-root > svg {
  position: absolute; inset: 0; z-index: 2; overflow: visible;
}
.pc-wrapper .pplot-root svg .tick text {
  font-size: 12px; paint-order: stroke fill; stroke: var(--lh-bg); stroke-width: 3px;
  stroke-linejoin: round;
}
.pc-wrapper .pplot-root svg g line,
.pc-wrapper .pplot-root svg g path.domain {
  stroke: color-mix(in srgb, var(--lh-fg) 72%, transparent) !important;
  stroke-width: 2px !important;
}
.pc-wrapper .pplot-root svg .tick line {
  stroke: color-mix(in srgb, var(--lh-fg) 58%, transparent) !important;
  stroke-width: 1.5px !important;
}
.pc-wrapper .pplot-root svg text {
  fill: var(--lh-fg) !important; font-weight: 500;
  text-shadow: 0 1px 2px var(--lh-bg), 1px 0 2px var(--lh-bg), -1px 0 2px var(--lh-bg), 0 -1px 2px var(--lh-bg) !important;
}
.pc-wrapper .pplot-root svg rect.overlay {
  fill: color-mix(in srgb, var(--lh-fg) 7%, transparent) !important;
  stroke: color-mix(in srgb, var(--lh-border) 75%, transparent) !important;
  stroke-width: 1px !important; rx: 4px;
}
.pc-wrapper .pplot-root svg rect.overlay:hover {
  fill: color-mix(in srgb, var(--lh-tangle) 16%, transparent) !important;
  stroke: var(--lh-tangle) !important;
}
:host(marimo-tex) .katex-display {
  margin: 0.45rem 0 0.65rem !important; padding: 0.2rem 0 !important;
  background: transparent !important; border: 0 !important; overflow: visible !important;
}
:host(marimo-tex) .katex-display .katex { font-size: calc(1.85rem * var(--lh-tex-scale, 1)) !important; }
:host(marimo-tex) .katex-display[data-lh-scroll] { overflow-x: auto !important; overflow-y: hidden !important; }
/* Keep hover and box selection in the plot, not invisible axis drags on toolbar-free charts. */
.js-plotly-plot:not(:has(.modebar)) .draglayer .drag:not(.nsewdrag) { pointer-events: none !important; }
@container (max-width: 480px) {
  .js-plotly-plot:has(.subplot.xy2, .subplot.x2y2) .annotation-text { font-size: clamp(10px, 3.4cqi, 14px) !important; }
}
:is([style*="flex-direction: row"], [style*="flex-direction:row"]):has(> marimo-stat, > div > marimo-stat) {
  align-items: stretch !important;
}
:is([style*="flex-direction: row"], [style*="flex-direction:row"]) > div:has(> marimo-stat:only-child) { display: flex; }
marimo-stat, marimo-stat .text-card-foreground, :host(marimo-stat) .text-card-foreground {
  display: block; flex: 1; min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums;
}
:is(marimo-stat, :host(marimo-stat)) .text-card-foreground { height: 100%; box-sizing: border-box; padding: clamp(.75rem, 3vw, 1.5rem); }
:is(marimo-stat, :host(marimo-stat)) p.flex { align-items: center; min-height: 1.25rem; white-space: normal; }
:is(marimo-stat, :host(marimo-stat)) p.flex svg { flex: none; }
.admonition {
  background: var(--lh-muted) !important; color: var(--lh-fg) !important; overflow-wrap: anywhere;
  border: 1px solid var(--lh-border) !important; border-inline-start-width: 3px !important;
}
.admonition.neutral { --admonition-heading-color: var(--lh-muted-fg) !important; }
.admonition:is(.info,.success,.warning,.danger) { border-inline-start-color: var(--admonition-heading-color) !important; }
marimo-table { display: block; overflow-x: auto; inline-size: 100%; }
marimo-matrix { display: inline-block; max-width: 100%; overflow: visible !important; }
:host(marimo-matrix) > *, :host(marimo-matrix) [class*="overflow"] { overflow: visible !important; max-height: none !important; }
:host(marimo-matrix) table { border-collapse: collapse !important; border-spacing: 0 !important; }
:host(marimo-matrix) td {
  min-width: 5rem !important; height: 2.9rem !important; padding: 0.35rem 0.8rem !important;
  font-size: 1.2rem !important; font-weight: 600 !important; font-variant-numeric: tabular-nums;
}
:host(marimo-matrix) td[aria-valuenow] {
  color: var(--lh-tangle) !important;
  background-color: color-mix(in srgb, currentColor 10%, transparent);
}
:host(marimo-matrix) td[aria-valuenow^="-"] {
  color: light-dark(#be185d, #f472b6) !important;
}
:host(marimo-matrix) td[aria-valuenow="0"] {
  color: var(--lh-muted-fg) !important; background-color: transparent;
}
:host(marimo-matrix) td[aria-valuenow]:hover {
  background-color: color-mix(in srgb, currentColor 20%, transparent);
}
:host(marimo-matrix) input { font-size: 1.2rem !important; font-weight: 600 !important; }
:host(marimo-matrix) td.bracket-l:before { border-left-width: 2.5px !important; }
:host(marimo-matrix) td.bracket-r:after { border-right-width: 2.5px !important; }
.matrix-container.edgedraw .label {
  paint-order: stroke; stroke: var(--lh-bg); stroke-width: 4.5px; stroke-linejoin: round; font-weight: 600;
}
.matrix-container.edgedraw .link { stroke-opacity: 0.55; }
.griddraw button[title="Toggle theme"], .griddraw button[aria-label="Toggle theme"] { display: none !important; }
:host(marimo-slider) .text-xs.text-muted-foreground,
:host(marimo-range-slider) .text-xs.text-muted-foreground {
  min-width: 4.5ch; text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; flex: 0 0 auto;
  font-size: 0.875rem !important; font-weight: 500; color: var(--lh-fg) !important;
}
/* One accent for sliders, dials and active marks (marimo ships teal in dark mode, a lighter blue in light mode). */
:is(:host(marimo-slider), :host(marimo-range-slider)) .bg-blue-500 { background-color: var(--lh-tangle) !important; }
:is(:host(marimo-slider), :host(marimo-range-slider)) .border-blue-500 { border-color: var(--lh-tangle) !important; }
:host(marimo-range-slider) .text-xs.text-muted-foreground { min-width: 9ch; }
/* A slider on its own line has room for a longer, finer track. Sliders sharing a row keep the short one. */
:host(:is(marimo-slider, marimo-range-slider):not([data-full-width="true"])) .gap-2 > [data-orientation="horizontal"] { width: clamp(9rem, 32vw, 24rem); }
:host-context(:is([style*="flex-flow: row"], [style*="flex-flow: wrap"])) .mo-label .gap-2 > [data-orientation="horizontal"][data-orientation] { width: 9rem; }
:host-context([data-lh-pane="left"]) .mo-label {
  display: flex !important; flex-direction: column !important; align-items: stretch !important;
  width: 100% !important; gap: 0.35rem !important; padding-right: 0 !important;
}
:host-context([data-lh-pane="left"]) .mo-label > [part="label"] {
  font-size: 0.84rem; color: var(--lh-muted-fg); line-height: 1.3;
}
:host-context([data-lh-pane="left"]) .mo-label > :last-child {
  display: flex !important; align-items: center !important; width: 100% !important; gap: 0.65rem !important;
}
:host-context([data-lh-pane="left"]) .mo-label > :last-child > :first-child {
  flex: 1 1 auto !important; width: 100% !important; min-width: 0 !important;
}
:host(marimo-table) table { min-inline-size: 100%; font-size: 0.875rem; font-variant-numeric: tabular-nums; }
:host(marimo-table) th {
  font-size: 0.8125rem; font-weight: 600; color: var(--lh-fg);
  border-bottom: 1px solid var(--lh-border); padding: 0.5rem 0.75rem;
}
:host(marimo-table) td {
  padding: 0.5rem 0.75rem; line-height: 1.45; color: var(--lh-fg);
  border-bottom: 1px solid color-mix(in srgb, var(--lh-fg) 10%, transparent);
}
/* A short table needs no column picker or row count. Search, paging and selection keep their bars. */
:host(marimo-table) .rounded-md > .border-b.h-10:has(> .ml-auto:only-child),
:host(marimo-table) .border-t:has(> .justify-end):not(:has(button, input, select)) { display: none !important; }
:host(marimo-button) button, :host(marimo-button) button * { white-space: nowrap; }
:host(marimo-table) tbody tr:hover { background: color-mix(in srgb, var(--lh-fg) 4%, transparent); }
:host(marimo-table) td:focus,
:host(marimo-table) td:focus-within,
:host(marimo-table) td[data-state="open"],
:host(marimo-table) td[data-selected],
:host(marimo-table) td[aria-selected="true"],
:host(marimo-table) tr[data-state="selected"] td {
  background: color-mix(in srgb, var(--lh-tangle) 16%, var(--lh-bg)) !important;
  color: var(--lh-fg) !important;
}
:host(marimo-table) [role="menu"],
:host(marimo-table) [data-radix-popper-content-wrapper] > * {
  background: var(--lh-bg) !important; color: var(--lh-fg) !important; border-color: var(--lh-border) !important;
}
:host(marimo-anywidget) { display: block; max-width: 100%; }
marimo-callout-output, marimo-image-comparison, marimo-anywidget { display: block; max-width: 100%; }
marimo-ui-element:has(> marimo-anywidget) { display: block; max-width: 100%; min-width: 0; }
audio { display: block; width: 100%; height: 54px; color-scheme: inherit; }
:host(marimo-image-comparison) img-comparison-slider {
  display: block !important; width: 100% !important; max-width: 100%;
}
:host(marimo-image-comparison) > div,
:host(marimo-image-comparison) img-comparison-slider {
  min-height: var(--lh-img-compare-height, 0px);
}
:host(marimo-image-comparison) img-comparison-slider > img {
  display: block; width: 100%; max-width: 100%; height: auto !important; object-fit: contain;
}
.gd-canvas, .circular-slider-svg {
  box-sizing: border-box; max-width: 100%; height: auto !important;
}
.latex-tangle, .formula-animation {
  min-width: min(100%, 260px); max-width: 100%; box-sizing: border-box;
  color-scheme: inherit !important; font-family: var(--lh-body) !important;
  --lt-stage: var(--lh-muted) !important; --lt-surface: var(--lh-bg) !important;
  --lt-line: var(--lh-border) !important; --lt-ink: var(--lh-fg) !important; --lt-muted: var(--lh-muted-fg) !important;
  --fa-stage: var(--lh-muted) !important; --fa-surface: var(--lh-bg) !important;
  --fa-line: var(--lh-border) !important; --fa-ink: var(--lh-fg) !important; --fa-muted: var(--lh-muted-fg) !important;
  --fa-box-bg: var(--lh-bg) !important; --fa-box-ink: var(--lh-fg) !important;
  --fa-btn-bg: var(--lh-bg) !important; --fa-btn-hover: var(--lh-border) !important;
}
/* The formula is the control, so it reads like the page's other math: no box, and underlines on what drags. */
.latex-tangle__stage { grid-template-columns: minmax(0, 1fr); min-height: 0 !important; padding: 2px clamp(8px, 1.5vw, 18px) !important; border: 0 !important; background: none !important; }
.latex-tangle__formula [data-tangle-param] { border-bottom: 2px dotted color-mix(in srgb, currentColor 65%, transparent); }
.latex-tangle__footer { min-height: 0 !important; padding: 0 !important; justify-content: center !important; }
.latex-tangle__reset { background: none !important; color: var(--lh-muted-fg) !important; font-weight: 500 !important; }
.latex-tangle__formula { font-size: 1.85rem !important; }
.latex-tangle__formula .katex { font-size: calc(1em * var(--lh-tex-scale, 1)) !important; }
.formula-animation__formula { font-size: clamp(1.05rem, 2.2vw, 1.8rem) !important; }
.formula-animation__controls { flex-wrap: wrap; }
.circular-slider-wrapper { --cs-track: var(--lh-border) !important; --cs-text: var(--lh-fg) !important; --cs-handle: var(--lh-bg) !important; }
.circular-slider-wrapper :is(.circular-slider-title,.circular-slider-label) { white-space: normal; overflow-wrap: anywhere; }
.griddraw {
  --gd-panel: var(--lh-muted) !important; --gd-bg: var(--lh-bg) !important; --gd-panel-border: var(--lh-border) !important;
  --gd-button: var(--lh-bg) !important; --gd-button-hover: var(--lh-border) !important;
  --gd-text: var(--lh-fg) !important; --gd-ink: var(--lh-fg) !important; --gd-grid: var(--lh-border) !important;
}
.heatmap-select { --hs-bg: var(--lh-bg) !important; --hs-tick: var(--lh-fg) !important; --hs-label: var(--lh-fg) !important; --hs-frame: var(--lh-border) !important; }
/* These canvases hit-test in unscaled CSS pixels. Keep their coordinate space local. */
.heatmap-select, div[style*="inline-block"]:has(> canvas:only-child), .griddraw { max-width: 100%; box-sizing: border-box; overflow-x: auto; }
/* Intrinsic canvas coordinates must not scale. Center compact instruments without stretching them. */
:host(marimo-anywidget) div:has(> .heatmap-select:only-child, > .griddraw:only-child),
:host(marimo-anywidget) div:has(> div[style*="inline-block"]:only-child > canvas:only-child) { text-align: center; }
:host(marimo-anywidget) :is(.heatmap-select,.griddraw) { text-align: start; }
.tangle-value,.tangle-input,.tangle-choice { color: var(--lh-tangle) !important; border-bottom-color: var(--lh-tangle-border) !important; }
</style><script>
(() => {
 try { localStorage.removeItem('MathJax-Menu-Settings'); } catch {}
 window.MathJax = Object.assign(window.MathJax || {}, {options: {
   enableMenu:false, enableAssistiveMml:false, enableExplorer:false, enableComplexity:false, enableEnrichment:false,
   menuOptions: {settings: {renderer:'SVG', assistiveMml:false, explorer:false, collapsible:false, autocollapse:false}}
 }});
 const root = document.documentElement;
 const params = new URLSearchParams(location.search);
 if (params.get('embed') === 'true') root.classList.add('lh-embed');
 if (params.get('inline') === '1') root.classList.add('lh-inline');
 const styled = new WeakSet();
 let widgetSheet;
 const widgets = 'marimo-anywidget, marimo-stat, marimo-callout-output, marimo-matrix, marimo-table, marimo-slider, marimo-range-slider, marimo-image-comparison, marimo-vega, marimo-plotly, marimo-tex, marimo-button[data-kind*="neutral"], marimo-button:not([data-kind])';
 let plots;
 let visualSiblings;
 let layoutState = {expanded:false, availableHeight:0};
 const compactPlots = new WeakMap();
 const lastPlotWidth = new WeakMap();
 const lastSiblingHeight = new WeakMap();
 const relayoutingPlots = new WeakSet();
 const boundPlots = new WeakSet();
 const expectedSizes = new WeakMap();
 const pendingPlots = new Map();
 let isParked = false, plotFrame = 0;
 const rowSelector = ':is([style*="flex-flow: wrap"], [style*="flex-direction: row"], [style*="flex-direction:row"]):has(> :nth-child(2))';
 const sizeChanged = (plot, {width, height}) => plot.layout.autosize !== false ||
   Math.abs((plot.layout.height || 0) - height) >= 2 || Math.abs((plot.layout.width || 0) - width) >= 2 ||
   Math.abs((plot._fullLayout.height || 0) - height) >= 2 || Math.abs((plot._fullLayout.width || 0) - width) >= 2;
 const pairedVisualHeight = (target, maxH) => {
   const row = target?.closest?.(rowSelector);
   if (!row?.querySelectorAll) return 0;
   let best = 0;
   for (const sib of row.querySelectorAll('marimo-anywidget, marimo-image-comparison')) {
     if (sib === target || sib.contains?.(target)) continue;
     const box = sib.querySelector?.('.lh-smooth-compare, .lh-cmp') || sib.shadowRoot?.querySelector?.('.lh-smooth-compare, .lh-cmp, canvas, img') || sib;
     const h = Math.round(box.getBoundingClientRect().height);
     if (h >= 220 && h <= maxH && h > best) best = h;
   }
   return best;
 };
 const hasFluidPlotPeer = target => {
   const row = target?.closest?.(rowSelector);
   if (!row?.querySelectorAll) return false;
   for (const sib of row.querySelectorAll('marimo-plotly')) {
     if (sib === target) continue;
     const peerMeta = sib.shadowRoot?.querySelector?.('.js-plotly-plot')?._fullLayout?.meta;
     if (peerMeta && !peerMeta.lhSquare) return true;
   }
   return false;
 };
 const plotInfo = host => {
   const raw = host.getAttribute?.('data-figure') ?? '';
   const known = infos.get(host);
   if (known?.raw === raw) return known;
   const info = {raw, managed:raw.includes('"lhAutoHeight":true'), square:raw.includes('"lhSquare":true')};
   if (info.square) {
     try {
       const {margin:m = {}, xaxis, yaxis, meta, height} = JSON.parse(raw).layout;
       const span = axis => Array.isArray(axis?.range) ? Math.abs(axis.range[1] - axis.range[0]) : 0;
       const ratio = span(xaxis) / span(yaxis);
       Object.assign(info, {ratio:ratio > 0.4 && ratio < 2.5 ? ratio : 1, base:Number(meta?.lhBaseHeight ?? height) || 400,
         x:Number(m.l ?? 50) + Number(m.r ?? 16), y:Number(m.t ?? 72) + Number(m.b ?? 46)});
     } catch { info.square = false; }
   }
   infos.set(host, info);
   return info;
 };
 const infos = new WeakMap();
 const composed = {key:'', sizes:new WeakMap(), rows:[]};
 let fitted = {key:''};
 // In fullscreen, give charts the height the rest of the lesson leaves free.
 const heightBudget = boxes => {
   const {expanded, availableHeight} = layoutState;
   if (!expanded || availableHeight <= 450) return 0;
   const key = availableHeight + '|' + window.innerWidth;
   if (fitted.key === key) return fitted.height;
   const guess = Math.round(Math.max(420, Math.min(680, availableHeight * 0.64)));
   const app = document.getElementById('App')?.getBoundingClientRect?.().height;
   if (!app || !boxes?.length) return guess;
   const bands = [];
   const panes = [...document.querySelectorAll('[data-lh-pane="left"]')];
   for (const {top, bottom} of [...boxes, ...panes].map(el => el.getBoundingClientRect()).sort((a, b) => a.top - b.top)) {
     const band = bands.at(-1);
     if (band && top < band.bottom - 8) band.bottom = Math.max(band.bottom, bottom);
     else bands.push({top, bottom});
   }
   const rest = app - bands.reduce((sum, band) => sum + band.bottom - band.top, 0);
   fitted = {key, height:Math.round(Math.max(380, Math.min(900, (availableHeight - rest - 16) / bands.length)))};
   return fitted.height;
 };
 // The row can settle a few pixels after its charts first draw.
 const rowSizes = new ResizeObserver(() => {
   if (!isParked && composed.rows.some(([box, width]) => !box.isConnected || box.clientWidth && box.clientWidth !== width)) compose();
 });
 let composedFrame = 0;
 // Equal-width cells leave uneven gaps around square charts. Size each square chart to its row, give
 // any other chart the rest, and center what still cannot be filled.
 const compose = () => {
   if (composedFrame || isParked) return;
   composedFrame = requestAnimationFrame(() => { composedFrame = 0; });
   const hosts = [...document.querySelectorAll('marimo-plotly')].filter(host => plotInfo(host).managed);
   if (!hosts.length) {
     if (composed.rows.length) {
       rowSizes.disconnect();
       composed.rows = [];
       composed.key = '';
       composed.sizes = new WeakMap();
       document.documentElement.style.removeProperty('--lh-stage');
     }
     return;
   }
   const panes = [...document.querySelectorAll('[data-lh-pane="left"]')].map(pane => pane.offsetWidth);
   const key = JSON.stringify([window.innerWidth, layoutState, panes, hosts.map(host => {
     const {square, ratio, base, x, y} = plotInfo(host);
     return [square, ratio, base, x, y];
   })]);
   if (key === composed.key && hosts.every(host => composed.sizes.has(host)) && composed.rows.every(([box, width]) => box.clientWidth === width)) return;
   const changed = !!composed.key;
   composed.key = key;
   const style = document.documentElement.style;
   style.removeProperty('--lh-stage');
   const stage = document.querySelector('#App > div');
   const groups = new Map();
   for (const host of hosts) {
     const row = host.closest(rowSelector);
     const box = row ?? host.closest('[data-lh-pane]') ?? host.parentElement;
     groups.set(box, [...groups.get(box) ?? [], host]);
     composed.sizes.set(host, null);
   }
   const budget = heightBudget([...groups.keys()]);
   let spare = Infinity;
   for (const [box, plots] of groups) {
     const isRow = box.matches(rowSelector);
     const cells = isRow ? [...box.children].map(cell => ({cell, plots:plots.filter(host => cell.contains(host))})) : [{plots}];
     const squares = plots.filter(host => plotInfo(host).square);
     const width = Math.floor(box.clientWidth);
     if (!squares.length || !width || cells.some(cell => cell.plots.length > 1) || squares.some(host => pairedVisualHeight(host, 580) >= 220)) { spare = 0; continue; }
     const gap = isRow ? parseFloat(getComputedStyle(box).columnGap) || 0 : 0;
     const others = cells.filter(cell => !squares.includes(cell.plots[0]));
     const limit = budget || Math.max(440, Math.min(480, plotInfo(squares[0]).base));
     const fit = (host, room) => {
       const {ratio, x, y} = plotInfo(host);
       const side = Math.max(150, Math.min(limit - y, (room - x) / ratio));
       return {width:Math.floor(side * ratio + x), height:Math.round(side + y), squareMode:'center'};
     };
     let columns = cells.length, room, sizes, rest = 0;
     for (; columns > 1; columns--) {
       room = Math.floor((width - 2 - gap * (columns - 1)) / columns);
       if (others.length) {
         // Square charts and other content share one row or stack; nothing in between reads well.
         if (columns < cells.length) continue;
         sizes = squares.map(host => fit(host, Math.min(width * 0.6, width - (gap + 300) * others.length) / squares.length));
         rest = (width - 2 - gap * (columns - 1) - sizes.reduce((sum, size) => sum + size.width, 0)) / others.length;
         if (rest >= 300 && sizes.every(size => size.width >= 280)) break;
       } else if (room >= 280) break;
     }
     if (columns === 1) room = width;
     if (columns === 1 || !others.length) sizes = squares.map(host => fit(host, room));
     const tall = Math.max(...sizes.map(size => size.height));
     // Keep other charts from stretching into a thin strip on very wide screens.
     if (columns > 1 && others.length) rest = Math.floor(Math.min(rest, tall * 2.3));
     squares.forEach((host, index) => {
       composed.sizes.set(host, sizes[index]);
       host.style.maxWidth = sizes[index].width + 'px';
       host.style.marginInline = 'auto';
     });
     let used = 0;
     for (const {cell, plots:[host]} of cells) {
       const size = composed.sizes.get(host);
       const span = size?.width ?? (columns > 1 ? rest : width);
       if (!size && host && columns > 1) composed.sizes.set(host, {width:rest, height:tall, squareMode:''});
       used = columns > 1 ? used + span : Math.max(used, span);
       if (cell) {
         cell.style.setProperty('flex', columns > 1 || !others.length ? '0 0 ' + span + 'px' : '1 1 100%', 'important');
         cell.style.setProperty('min-width', '0', 'important');
       }
     }
     if (columns > 1) used = Math.min(width, (used / cells.length) * columns + gap * (columns - 1) + 2);
     if (isRow) box.style.justifyContent = 'center';
     spare = Math.min(spare, width - used);
   }
   const natural = stage?.clientWidth ?? 0;
   const target = Math.max(640, natural - Math.floor(spare));
   if (Number.isFinite(spare) && target < natural - 8) style.setProperty('--lh-stage', target + 'px');
   composed.rows = [...groups.keys()].map(box => [box, box.clientWidth]);
   rowSizes.disconnect();
   for (const [box] of composed.rows) rowSizes.observe(box);
   if (changed) for (const host of hosts) if (boundHost(host)) queuePlot(host, host.getBoundingClientRect().width);
 };
 const boundHost = host => !!host.shadowRoot?.querySelector('.js-plotly-plot')?._fullLayout;
 const computeManagedSize = (target, layout, width) => {
   compose();
   const planned = composed.sizes.get(target);
   if (planned) return planned;
   const expandedBudget = heightBudget();
   const base = Number(layout?.meta?.lhBaseHeight) || Number(layout?.height) || 360;
   const paired = pairedVisualHeight(target, expandedBudget ? Math.max(expandedBudget, 580) : 480);
   if (paired >= 220) {
     const w = layout?.meta?.lhSquare ? Math.min(width, paired + 76) : width;
     return {width: Math.round(w), height: paired, squareMode: layout?.meta?.lhSquare ? 'center' : ''};
   }
   if (layout?.meta?.lhSquare) {
     const fluidPeer = hasFluidPlotPeer(target);
     const m = layout?.margin || {};
     const mL = Number(m.l ?? 50), mR = Number(m.r ?? 16), mT = Number(m.t ?? 72), mB = Number(m.b ?? 46);
     const sqCap = expandedBudget
       ? Math.min(expandedBudget, 640)
       : (fluidPeer ? Math.min(440, Math.round(base * 1.18)) : Math.min(460, Math.max(base, 440)));
     const height = fluidPeer
       ? (width < 400 ? Math.max(240, Math.min(base, Math.round(width * 0.92))) : Math.min(sqCap, base))
       : (width < 400
         ? Math.max(240, Math.min(base, Math.round(width * 0.92)))
         : Math.max(base, Math.min(sqCap, Math.round(width * 0.86))));
     const plotBox = Math.max(160, height - mT - mB);
     const tightW = Math.min(width, Math.max(Math.round(plotBox + mL + mR + 24), Math.min(width, 410)));
     return {width: Math.round(tightW), height, squareMode: 'center'};
   }
   const inlineCap = Math.min(440, Math.round(base * 1.18));
   const inlineTarget = width < 440
     ? Math.max(240, Math.min(base, Math.round(width * 0.85)))
     : Math.max(base, Math.min(inlineCap, Math.round(width * (width < 760 ? 0.52 : 0.42))));
   const height = expandedBudget
     ? Math.max(inlineTarget, Math.min(expandedBudget, Math.round(Math.max(400, width * 0.65))))
     : inlineTarget;
   return {width: Math.round(width), height, squareMode: ''};
 };
 const applySquareClasses = (host, {squareMode}) => {
   host.classList.toggle('lh-square', !!squareMode);
   host.classList.toggle('lh-square-center', squareMode === 'center');
 };
 const isSinglePlot = target => !layoutState.expanded && !target.closest?.(rowSelector);
 // On narrow charts, wrap the title and make room for every legend row above the plot.
 const fitHeader = (data, layout, width) => {
   const title = layout?.title?.text ?? '';
   if (typeof title !== 'string' || width >= 560 || /[$]|<[/a-z]/i.test(title)) return null;
   const base = Number(layout?.font?.size) || 12, size = Number(layout?.title?.font?.size) || base * 1.4;
   // The view buttons sit in the corner of a 3D chart.
   const limit = Math.max(12, Math.floor((width - (sceneNames(layout).length ? 108 : 12)) / (size * 0.49)));
   const lines = [''];
   for (const word of title.split(/\s+/)) {
     const line = lines.at(-1);
     if (line && line.length + word.length + 1 > limit) lines.push(word);
     else lines[lines.length - 1] = line ? line + ' ' + word : word;
   }
   const named = (data ?? []).filter(trace => trace.showlegend !== false);
   const legend = layout.legend ?? {};
   let rows = 0;
   if (layout.showlegend !== false && (named.length > 1 || named.some(trace => trace.showlegend)) &&
       legend.orientation === 'h' && (legend.y ?? 0) >= 1) {
     const sizes = named.map(trace => String(trace.name ?? 'trace 0').length * base * 0.55 + 46);
     const inner = width - Number(layout.margin?.l ?? 56) - Number(layout.margin?.r ?? 18);
     rows = sizes.reduce((sum, value) => sum + value, 0) <= inner ? 1
       : Math.ceil(named.length / Math.max(1, Math.floor(inner / Math.max(...sizes))));
   }
   const top = Number(layout.margin?.t ?? 72);
   if (!title) {
     const above = (layout.annotations ?? []).some(note => note.yref === 'paper' && note.y >= 1) ? 24 : 0;
     const extra = rows ? Math.max(0, Math.ceil(14 + rows * base * 1.55 + above - top)) : 0;
     return extra ? {text:'', top:top + extra, extra, pad:0} : null;
   }
   // Plotly anchors a wrapped title by its first line's middle; pad it back inside the chart.
   const pad = lines.length > 1 ? Math.round(size * 0.7) : 0;
   const extra = Math.max(0, Math.ceil(14 + pad + lines.length * size * 1.3 + (rows ? rows * base * 1.55 + 8 : 0) - top));
   return lines.length === 1 && !extra ? null : {text: lines.join('<br>'), top: top + extra, extra, pad};
 };
 const authored = new WeakMap();
 const drawn = new WeakMap();
 const retried = new WeakSet();
 // marimo re-renders each figure update several times with identical input. Draw it once.
 // Plotly caches private fields and inferred axis types on the objects it draws. Ignore both.
 const figureKey = (gd, data, layout) => {
   const axes = Object.fromEntries(Object.entries(layout ?? {}).filter(([name]) => /^[xy]axis\d*$/.test(name))
     .map(([name, axis]) => [name, {...axis, type:axis?.type ?? gd?._fullLayout?.[name]?.type ?? null}]));
   const sort = value => value && typeof value === 'object' && !Array.isArray(value) && !ArrayBuffer.isView(value)
     ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]])) : value;
   return JSON.stringify([data, {...layout, ...axes}], (name, value) => name[0] === '_' ? undefined : sort(value));
 };
 // The bundled Plotly's react() leaves moved lines, bands and labels where they were. Move them with relayout().
 const marks = new WeakMap();
 const moveMarks = (gd, layout, result) => {
   if (!gd || typeof gd !== 'object' || !layout) return result;
   const now = JSON.stringify([layout.shapes, layout.annotations], (name, value) => name[0] === '_' ? undefined : value);
   const last = marks.get(gd);
   marks.set(gd, now);
   if (last === undefined || last === now) return result;
   return Promise.resolve(result).then(async drawnPlot => {
     if (marks.get(gd) !== now || !gd.isConnected) return drawnPlot; // A newer update draws its own.
     const busy = relayoutingPlots.has(gd);
     relayoutingPlots.add(gd);
     try { await window.Plotly.relayout(gd, {shapes:gd.layout.shapes ?? [], annotations:gd.layout.annotations ?? []}); }
     finally { if (!busy) relayoutingPlots.delete(gd); }
     return drawnPlot;
   });
 };
 // A note centred near an edge can be wider than the room it has. Slide it back into the chart.
 const keepNotesInside = gd => {
   const chart = gd?.querySelector?.('.main-svg')?.getBoundingClientRect();
   for (const note of chart?.width ? gd.querySelectorAll('.annotation') : []) {
     if (note.querySelector('.annotation-arrow-g')) continue;
     note.style.transform = '';
     const box = note.getBoundingClientRect();
     const shift = box.width >= chart.width ? 0 : Math.max(0, chart.left + 2 - box.left) - Math.max(0, box.right - chart.right + 2);
     if (shift) note.style.transform = 'translateX(' + shift + 'px)';
   }
 };
 const drawOnce = (react, self, gd, data, layout, config) => {
   let key;
   try { if (config?.displayModeBar === false) key = figureKey(gd, data, layout); } catch { /* Draw unserializable figures. */ }
   const last = drawn.get(gd), fresh = !gd?._fullLayout;
   const blank = gd?.querySelector && !gd.querySelector('.main-svg');
   if (key && !fresh && !blank && last?.key === key && performance.now() - last.at < 250) return last.result;
   const result = moveMarks(gd, layout, react.call(self, gd, data, layout, config));
   if (layout?.annotations?.length) Promise.resolve(result).then(() => keepNotesInside(gd)).catch(() => {});
   if (key && fresh) key = figureKey(gd, data, layout); // Axis types are known only after the first draw.
   if (gd && typeof gd === 'object') {
     clearTimeout(last?.expiry);
     const draw = {key, at: performance.now(), result: Promise.resolve(result)};
     if (key) draw.expiry = setTimeout(() => { draw.key = undefined; }, 300);
     drawn.set(gd, draw);
     // A failed draw must not suppress the next one. Try once more, then report it.
     Promise.resolve(result).catch(error => {
       if (drawn.get(gd) === draw) drawn.delete(gd);
       if (retried.has(gd)) return report(error?.message ?? error);
       retried.add(gd);
       setTimeout(() => { if (gd.isConnected) window.Plotly.react(gd, data, layout, config); }, 150);
     });
   }
   return result;
 };
 const sceneNames = layout => Object.keys(layout ?? {}).filter(name => /^scene\d*$/.test(name));
 // 3D charts turn and zoom, and keep the learner's view while other controls redraw them.
 const liveScene = (data, layout, config) => {
   // A 3D trace gets a scene even when the notebook never mentions one.
   const used = (Array.isArray(data) ? data : []).filter(trace => /3d$|^(surface|cone|streamtube|volume|isosurface)$/.test(trace?.type)).map(trace => trace.scene || 'scene');
   const names = [...new Set([...sceneNames(layout), ...used])];
   if (!names.length) return [layout, config];
   const scenes = Object.fromEntries(names.map(name => [name, {...layout?.[name], dragmode:layout?.[name]?.dragmode || 'turntable'}]));
   return [{uirevision:'lh', ...layout, ...scenes}, {...config, scrollZoom:'gl3d'}];
 };
 // On a phone the axis names take up more of a 3D view, so look from a little further away.
 const stepBack = layout => ({...layout, ...Object.fromEntries(sceneNames(layout).filter(name => layout[name].camera?.eye).map(name => {
   const {eye} = layout[name].camera;
   return [name, {...layout[name], camera:{...layout[name].camera, eye:{x:eye.x * 1.18, y:eye.y * 1.18, z:eye.z * 1.18}}}];
 }))});
 // marimo rebuilds the chart element when its cell reruns, so the learner's view is kept by position in the lesson.
 const views = new Map();
 const viewKey = host => {
   const cell = host?.closest?.('.marimo-cell');
   return cell && cell.id + '/' + [...cell.querySelectorAll('marimo-plotly')].indexOf(host);
 };
 const saveView = (host, changes) => {
   const turned = Object.entries(changes ?? {}).filter(([name, value]) => /^scene\d*\.(camera|aspect)/.test(name) && value);
   if (turned.length) views.set(viewKey(host), {...views.get(viewKey(host)), ...Object.fromEntries(turned)});
 };
 const withView = (host, layout) => {
   const saved = views.size && views.get(viewKey(host));
   if (!saved) return layout;
   const next = {...layout};
   for (const [name, value] of Object.entries(saved)) {
     const [scene, part] = name.split('.');
     if (next[scene]) next[scene] = {...next[scene], [part]:value};
   }
   return next;
 };
 const icons = {
   reset:['Reset view', 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5'], in:['Zoom in', 'M12 5v14M5 12h14'], out:['Zoom out', 'M5 12h14'],
 };
 const addViewControls = (parent, canvasOf, reset) => {
   if (!parent || [...parent.children].some(node => node.classList.contains('lh-view'))) return;
   const bar = document.createElement('div');
   bar.className = 'lh-view';
   const zoom = deltaY => canvasOf()?.dispatchEvent(new WheelEvent('wheel', {deltaY, bubbles:true, cancelable:true, composed:true}));
   for (const [name, act] of [['out', () => zoom(120)], ['in', () => zoom(-120)], ['reset', reset]]) {
     const button = document.createElement('button');
     button.type = 'button';
     button.title = icons[name][0];
     button.setAttribute('aria-label', icons[name][0]);
     button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name][1] + '"/></svg>';
     button.addEventListener('click', act);
     bar.append(button);
   }
   parent.append(bar);
 };
 const resetScene = plot => {
   const source = authored.get(plot)?.layout ?? {};
   const changes = {};
   for (const name of sceneNames(plot._fullLayout)) {
     const {camera = null, aspectmode = null, aspectratio = null} = source[name] ?? {};
     Object.assign(changes, {[name + '.camera']:camera, [name + '.aspectmode']:aspectmode, [name + '.aspectratio']:aspectratio});
   }
   return window.Plotly.relayout(plot, changes);
 };
 // Scrolling the page over a 3D view must keep scrolling the page. Click the view first to zoom with the wheel.
 let zooming;
 const sceneAt = event => event.composedPath().find(node => node.matches?.('.gl-container, .three-widget-container'));
 addEventListener('pointerdown', event => { zooming = sceneAt(event); }, true);
 addEventListener('pointermove', event => { if (zooming && !event.buttons && sceneAt(event) !== zooming) zooming = undefined; }, true);
 addEventListener('wheel', event => {
   if (event.isTrusted && !layoutState.expanded && sceneAt(event) && sceneAt(event) !== zooming) event.stopImmediatePropagation();
 }, {capture:true, passive:true});
 addEventListener('lh-scene', event => {
   const scene = event.composedPath()[0], box = scene.querySelector('.three-widget-container');
   addViewControls(box, () => box.querySelector('canvas'), () => scene.dispatchEvent(new CustomEvent('lh-view-reset')));
 });
 // Play a slider from end to end. Each step waits for the chart, so slow lessons do not fall behind.
 let lastDraw = 0, stopPlaying;
 const playIcon = on => '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="' + (on ? 'M2 1h3v10H2zM7 1h3v10H7z' : 'M2.5 1v10l8-5z') + '"/></svg>';
 const addPlayButton = host => {
   const shadow = host.shadowRoot, {start, stop, step, steps, disabled, orientation = ''} = host.dataset;
   const stops = JSON.parse(steps || '[]') ?? [], count = stops.length ? stops.length - 1 : Math.round((stop - start) / (Number(step) || (stop - start) / 100));
   // A slider inside a form does nothing until it is submitted.
   if (!(count >= 3) || disabled === 'true' || orientation.includes('vertical') || host.getRootNode() !== document || shadow.querySelector('.lh-play')) return;
   const button = document.createElement('button');
   button.type = 'button';
   button.className = 'lh-play';
   const show = on => { button.innerHTML = playIcon(on); button.title = on ? 'Pause' : 'Play through every value'; button.setAttribute('aria-label', button.title); button.setAttribute('aria-pressed', String(on)); };
   const press = key => shadow.querySelector('[role="slider"]')?.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles:true, composed:true, cancelable:true}));
   const stride = Math.max(1, Math.round(count / 60)), pause = Math.max(90, Math.min(700, 6000 * stride / count));
   button.addEventListener('click', () => {
     if (stopPlaying?.host === host) return stopPlaying();
     stopPlaying?.();
     let timer;
     stopPlaying = () => { clearTimeout(timer); stopPlaying = undefined; show(false); };
     stopPlaying.host = host;
     show(true);
     const thumb = () => shadow.querySelector('[role="slider"]');
     const done = () => !host.isConnected || !thumb() || thumb().getAttribute('aria-valuenow') === thumb().getAttribute('aria-valuemax');
     if (done()) press('Home');
     const next = () => {
       if (done()) return stopPlaying?.();
       const began = performance.now();
       for (let i = 0; i < stride; i++) press('ArrowRight');
       const wait = () => {
         const slow = document.querySelector('marimo-plotly') && lastDraw < began && performance.now() - began < 900;
         timer = setTimeout(slow ? wait : next, slow ? 60 : 0);
       };
       timer = setTimeout(wait, pause);
     };
     timer = setTimeout(next, 250);
   });
   show(false);
   // Beside the value, so the pair never wraps apart. Marimo draws the row late and may redraw it.
   const attach = () => {
     const row = shadow.querySelector('[role="slider"]')?.closest('.flex.items-center.gap-2');
     if (row && row.lastElementChild !== button) row.append(button);
   };
   attach();
   new MutationObserver(attach).observe(shadow, {childList:true, subtree:true});
 };
 // Taking over a control by hand ends playback.
 for (const type of ['pointerdown', 'keydown']) addEventListener(type, event => {
   if (event.isTrusted && stopPlaying && !event.composedPath().some(node => node.classList?.contains('lh-play'))) stopPlaying();
 }, true);
 const wrapPlotlyReact = () => {
   const P = window.Plotly;
   if (!P || typeof P.react !== 'function' || P.react.__lhWrapped) return;
   const origReact = P.react;
   const wrapped = function(gd, data, layout, config) {
     lastDraw = performance.now();
     try {
       const host = gd?.getRootNode?.()?.host;
       [layout, config] = liveScene(data, layout, config);
       if (!isParked && host?.localName === 'marimo-plotly' && layout && typeof layout === 'object') {
         if (layout.meta?.lhAutoHeight === false) {
           if (host.classList.contains('lh-managed')) {
             host.classList.remove('lh-managed', 'lh-single-plot');
             host.style.removeProperty('--lh-plot-height');
           }
         } else if (layout.meta?.lhAutoHeight) {
           const single = isSinglePlot(host);
           if (host.classList.contains('lh-single-plot') !== single) host.classList.toggle('lh-single-plot', single);
           const measuredW = Math.round(host.getBoundingClientRect().width);
           if (measuredW > 0) {
             if (measuredW < 380) layout = stepBack(layout);
             const sized = computeManagedSize(host, layout, measuredW);
             const fit = fitHeader(data, layout, sized.width);
             const width = sized.width, height = sized.height + (fit?.extra ?? 0);
             authored.set(gd, {data, layout});
             host.classList.add('lh-managed');
             host.style.setProperty('--lh-plot-height', height + 'px');
             applySquareClasses(host, sized);
             expectedSizes.set(gd, {width, height});
             relayoutingPlots.add(gd);
             const result = drawOnce(origReact, this, gd, data, {...withView(host, layout), autosize:false, width, height,
               ...(fit && {title:{...layout.title, text:fit.text, pad:{...layout.title.pad, t:fit.pad}}, margin:{...layout.margin, t:fit.top}})}, config);
             Promise.resolve(result).finally(() => {
               relayoutingPlots.delete(gd);
               if (isParked) return;
               const nowW = Math.round(host.getBoundingClientRect().width);
               if (host.isConnected && nowW > 0 && Math.abs(nowW - measuredW) >= 2) queuePlot(host, nowW);
             });
             return result;
           }
         }
       }
     } catch { /* Fall back to unmanaged Plotly.react on unexpected inputs. */ }
     return drawOnce(origReact, this, gd, data, withView(gd?.getRootNode?.()?.host, layout), config);
   };
   wrapped.__lhWrapped = true;
   P.react = wrapped;
 };
 const checkPlot = (target, plot) => {
   if (isParked) return;
   wrapPlotlyReact();
   if (!plot?._fullLayout || relayoutingPlots.has(plot) || pendingPlots.has(target)) return;
   const expected = expectedSizes.get(plot);
   if (expected ? sizeChanged(plot, expected) : plot._fullLayout.meta?.lhAutoHeight) {
     queuePlot(target, target.getBoundingClientRect().width);
   }
 };
 const bindPlot = target => {
   wrapPlotlyReact();
   const plot = target.shadowRoot?.querySelector('.js-plotly-plot');
   if (plot?._fullLayout && !boundPlots.has(plot)) {
     const afterPlot = () => checkPlot(target, plot);
     plot.on?.('plotly_afterplot', afterPlot);
     plot.addEventListener?.('plotly_afterplot', afterPlot);
     boundPlots.add(plot);
     if (sceneNames(plot._fullLayout).length) addViewControls(target.shadowRoot, () => plot.querySelector('.gl-container canvas'), () => { views.delete(viewKey(target)); resetScene(plot); });
     plot.on?.('plotly_relayout', changes => saveView(target, changes));
   }
   return plot;
 };
 const fitPlots = () => {
   plotFrame = 0;
   if (isParked) return;
   wrapPlotlyReact();
   for (const [target, measuredWidth] of pendingPlots) {
     if (!target.isConnected) continue;
     const plot = bindPlot(target);
     const layout = plot?._fullLayout;
     if (!layout) continue;
     const optedOut = layout.meta?.lhAutoHeight === false;
     if (optedOut && target.classList.contains('lh-managed')) {
       target.classList.remove('lh-managed', 'lh-single-plot');
       target.style.removeProperty('--lh-plot-height');
     }
     const managed = !optedOut && (!!layout.meta?.lhAutoHeight || target.classList.contains('lh-managed'));
     if (!managed && !layout.autosize) continue;
     const single = managed && isSinglePlot(target);
     let width = measuredWidth;
     if (target.classList.contains('lh-single-plot') !== single) {
       target.classList.toggle('lh-single-plot', single);
       width = target.getBoundingClientRect().width;
     }
     if (!width) continue;
     // Make room for adjacent panels without overriding authored legend or axis positions.
     const original = compactPlots.get(plot);
     let changes;
     if (width <= 480 && !original && layout.xaxis2?.domain[0] >= layout.xaxis?.domain[1]) {
       const {legend, yaxis2} = plot.layout;
       const restore = {};
       if (layout.showlegend && !legend?.orientation && legend?.x == null && legend?.y == null) {
         // Plotly synthesizes x/y on orientation changes; restore the whole legend on expansion.
         restore.legend = legend ?? null;
         changes = {legend:{...legend, orientation:'h', y:-0.4}};
       }
       if (yaxis2?.title?.text && !yaxis2.side && layout.xaxis2.domain[1] === 1) {
         restore['yaxis2.side'] = null;
         (changes ??= {})['yaxis2.side'] = 'right';
       }
       if (changes) compactPlots.set(plot, restore);
     } else if (width > 480 && original) {
       compactPlots.delete(plot);
       changes = original;
     }
     if (managed) {
       const sized = computeManagedSize(target, layout, width);
       const source = authored.get(plot);
       const fit = source && fitHeader(source.data, source.layout, sized.width);
       const expected = {width: sized.width, height: sized.height + (fit?.extra ?? 0)};
       const text = fit ? fit.text : source?.layout.title?.text;
       if (text && plot.layout.title?.text !== text) {
         changes = {...changes, 'title.text':text, 'title.pad.t':fit?.pad ?? 0, 'margin.t':fit ? fit.top : source.layout.margin?.t ?? null};
       }
       const top = fit ? fit.top : source?.layout.margin?.t;
       if (!text && top != null && plot.layout.margin?.t !== top) changes = {...changes, 'margin.t':top};
       target.classList.add('lh-managed');
       target.style.setProperty('--lh-plot-height', expected.height + 'px');
       applySquareClasses(target, sized);
       expectedSizes.set(plot, expected);
       if (changes || sizeChanged(plot, expected)) changes = {...changes, autosize:false, ...expected};
     } else if (changes || Math.abs(layout.width - width) >= 2) {
       changes = {autosize:true, ...changes};
     }
     if (changes && window.Plotly?.relayout) {
       relayoutingPlots.add(plot);
       Promise.resolve(window.Plotly.relayout(plot, changes)).catch(report).finally(() => relayoutingPlots.delete(plot));
     }
   }
   pendingPlots.clear();
 };
 const queuePlot = (target, width) => {
   if (isParked) return;
   if (!pendingPlots.size) plotFrame = requestAnimationFrame(fitPlots);
   pendingPlots.set(target, width);
 };
 const formulaWidgets = new Set();
 const formulaFits = new WeakMap();
 const refitFormulas = () => {
   for (const widget of formulaWidgets) {
     if (!widget.isConnected) formulaWidgets.delete(widget);
     else if (!isParked) formulaFits.get(widget)();
   }
 };
 document.fonts?.addEventListener('loadingdone', refitFormulas);
 const watchFormula = widget => {
   const shadow = widget.shadowRoot;
   const tex = widget.localName === 'marimo-tex';
   if (formulaFits.has(widget)) {
     formulaWidgets.add(widget);
     return;
   }
   if (!tex && !shadow.querySelector('.latex-tangle, .formula-animation')) return;
   let watched, lastWidth;
   const fit = () => {
     if (isParked || !watched?.clientWidth) return;
     const math = watched.querySelector(tex ? '.katex-html' : '.latex-tangle__formula .katex-html, .formula-animation .katex-html');
     if (!math) return;
     watched.style.removeProperty('--lh-tex-scale');
     if (tex) {
       watched.removeAttribute('data-lh-scroll');
       const scale = watched.clientWidth / math.scrollWidth;
       if (scale >= 1) return;
       watched.style.setProperty('--lh-tex-scale', String(Math.max(0.55, scale * 0.98)));
       if (scale * 0.98 < 0.55) watched.setAttribute('data-lh-scroll', '');
     } else {
       const pad = getComputedStyle(watched), room = watched.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
       const bases = [...math.querySelectorAll('.base')].map(base => base.getBoundingClientRect());
       const width = bases.length ? Math.max(...bases.map(r => r.right)) - Math.min(...bases.map(r => r.left)) : math.scrollWidth;
       if (width > room * 0.94) watched.style.setProperty('--lh-tex-scale', String(Math.max(0.5, room * 0.94 / width)));
     }
   };
   const sizes = new ResizeObserver(([{contentRect}]) => {
     if (isParked || Math.abs(contentRect.width - (lastWidth ?? -1)) < 1) return;
     lastWidth = contentRect.width;
     fit();
   });
   const watch = () => {
     if (isParked) return;
     const display = shadow.querySelector(tex ? '.katex-display' : '.latex-tangle__stage, .formula-animation');
     if (display === watched) return;
     if (watched) sizes.unobserve(watched);
     watched = display;
     lastWidth = undefined;
     if (watched) sizes.observe(watched);
   };
   formulaWidgets.add(widget);
   formulaFits.set(widget, () => { watch(); fit(); });
   watch();
   new MutationObserver(watch).observe(shadow, {childList:true, subtree:true});
 };
 const styleWidget = widget => {
   const shadow = widget.shadowRoot;
   if (isParked || !shadow) return;
   if (widget.localName === 'marimo-tex' || widget.localName === 'marimo-anywidget') watchFormula(widget);
   if (styled.has(shadow)) return;
   styled.add(shadow);
   if (!widgetSheet) {
     widgetSheet = new CSSStyleSheet();
     widgetSheet.replaceSync(document.getElementById('lh-widget-styles').textContent);
   }
   shadow.adoptedStyleSheets.push(widgetSheet);
   // A slider always shows its value, even when the lesson forgot to ask for it.
   if (/^marimo-(range-)?slider$/.test(widget.localName) && widget.dataset.showValue !== 'true') widget.dataset.showValue = 'true';
   if (widget.localName === 'marimo-slider') addPlayButton(widget);
   if (widget.localName === 'marimo-plotly') {
     plots ??= new ResizeObserver(entries => {
       if (isParked) return;
       for (const {target, contentRect} of entries) {
         if (Math.abs(contentRect.width - (lastPlotWidth.get(target) ?? -1)) < 2) continue;
         lastPlotWidth.set(target, contentRect.width);
         queuePlot(target, contentRect.width);
       }
     });
     plots.observe(widget);
     bindPlot(widget);
     new MutationObserver(records => {
       if (isParked) return;
       const plot = bindPlot(widget);
       if (!plot || relayoutingPlots.has(plot) || pendingPlots.has(widget)) return;
       checkPlot(widget, plot);
       if (pendingPlots.has(widget)) return;
       const figure = '.js-plotly-plot, .main-svg';
       for (const record of records) {
         if (record.type === 'attributes') continue;
         for (const node of record.addedNodes) {
           if (node.matches?.(figure) || node.querySelector?.(figure)) {
             queuePlot(widget, widget.getBoundingClientRect().width);
             return;
           }
         }
       }
     }).observe(shadow, {childList:true, subtree:true, attributes:true, attributeFilter:['style','height','width']});
   }
   if (widget.localName === 'marimo-anywidget' || widget.localName === 'marimo-image-comparison') {
     visualSiblings ??= new ResizeObserver(entries => {
       if (isParked) return;
       for (const {target, contentRect} of entries) {
         // Async widgets may hydrate well after their host is connected.
         if (target.localName === 'marimo-anywidget' && !formulaFits.has(target)) watchFormula(target);
         const h = Math.round(contentRect.height);
         if (h < 220 || Math.abs(h - (lastSiblingHeight.get(target) ?? -1)) < 4) continue;
         lastSiblingHeight.set(target, h);
         const row = target.closest?.(rowSelector);
         if (!row?.querySelectorAll) continue;
         for (const peer of row.querySelectorAll('marimo-plotly.lh-managed')) {
           const w = peer.getBoundingClientRect().width;
           if (w > 0) queuePlot(peer, w);
         }
       }
     });
     visualSiblings.observe(widget);
   }
   if (widget.localName === 'marimo-image-comparison') {
     let lastWidth;
     const reserve = height => {
       widget.style.minHeight = Math.round(height) + 'px';
       widget.style.setProperty('--lh-img-compare-height', widget.style.minHeight);
     };
     new ResizeObserver(([{contentRect:{width, height}}]) => {
       if (isParked) return;
       if (lastWidth !== undefined && Math.abs(width - lastWidth) >= 2) {
         lastWidth = width;
         widget.style.minHeight = '';
         widget.style.removeProperty('--lh-img-compare-height');
         requestAnimationFrame(() => {
           if (isParked) return;
           const current = widget.getBoundingClientRect();
           if (current.height >= 64 && Math.abs(current.width - lastWidth) < 2) reserve(current.height);
         });
       } else if (height >= 64) {
         lastWidth ??= width;
         reserve(height);
       }
     }).observe(widget);
   }
   if (widget.localName === 'marimo-vega' || widget.localName === 'marimo-button') {
     const style = document.createElement('style');
     style.textContent = widget.localName === 'marimo-vega'
       ? '.vega-actions-wrapper,.vega-actions,details[title="Click to view actions"],.vega-embed>details{display:none !important;}'
       : 'button{background: var(--lh-muted) !important; color: var(--lh-fg) !important; border-color: var(--lh-border) !important; box-shadow: none !important;}button:hover{background: color-mix(in srgb, var(--lh-muted), var(--lh-fg) 8%) !important;}';
     shadow.appendChild(style);
   }
 };
 const install = widget => {
   if (widget.shadowRoot) styleWidget(widget);
   else customElements.whenDefined(widget.localName).then(() => requestAnimationFrame(() => styleWidget(widget)));
 };
 const inspect = node => {
   if (!(node instanceof HTMLElement)) return;
   if (node.matches(widgets)) install(node);
   else if (node.childElementCount && !node.closest('.js-plotly-plot, .katex')) {
     for (const widget of node.querySelectorAll(widgets)) install(widget);
   }
 };
 const colors = {bg:'bg', fg:'fg', border:'border', muted:'muted', mutedFg:'muted-fg'};
 const applyTheme = msg => {
   const dark = msg.dark;
   const mode = dark ? 'dark' : 'light';
   root.dataset.theme = mode;
   root.style.colorScheme = mode;
   for (const el of [root, document.body]) {
     if (!el) continue;
     el.classList.toggle('dark', dark);
     el.classList.toggle('dark-theme', dark);
   }
   if (document.body) document.body.dataset.vscodeThemeKind = 'vscode-' + mode;
   for (const [key, name] of Object.entries(colors)) {
     const val = msg[key];
     if (typeof val === 'string' && CSS.supports('color', val)) root.style.setProperty('--lh-' + name, val);
     else root.style.removeProperty('--lh-' + name);
   }
   for (const [name, val] of [['sans',msg.fontSans], ['mono',msg.fontMono]]) {
     if (typeof val === 'string' && /^[\w "'.,-]{1,512}$/.test(val) && CSS.supports('font-family', val)) {
       root.style.setProperty('--lh-' + name, val);
     } else root.style.removeProperty('--lh-' + name);
   }
 };
 let theme = {dark: params.get('theme') === 'dark'};
 applyTheme(theme);
 const embedded = window !== parent;
 // The host normally uses no-referrer. Pin a non-opaque referrer when available.
 const parentOrigin = document.referrer && new URL(document.referrer).origin;
 const fromParent = e => {
   if (!embedded || e.source !== parent) return false;
   if (parentOrigin && parentOrigin !== 'null' && e.origin !== parentOrigin) return false;
   return !e.origin || e.origin === 'null' || /^(?:app|file):\/\//.test(e.origin) ||
     /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(e.origin);
 };
 addEventListener('message', e => {
   const msg = e.data;
   if (!fromParent(e) || msg?.type !== 'lh-marimo-theme' || typeof msg.dark !== 'boolean') return;
   theme = msg;
   applyTheme(theme);
 });
 const report = message => {
   const text = String(message || '').slice(-1500);
   if (!embedded || !text || /ResizeObserver loop/i.test(text)) return;
   parent.postMessage({type:'lh-marimo-error', message:text}, '*');
 };
 addEventListener('error', e => report(e.message));
 addEventListener('unhandledrejection', e => report(e.reason));
 const init = () => {
   applyTheme(theme);
   if (embedded) parent.postMessage({type:'lh-marimo-ready'}, '*');
   let app = document.getElementById('App');
   const inline = root.classList.contains('lh-inline');
   let painted = false, settled = false, frame = 0, last = 0;
   const placeholder = '.animate-spin, .animate-pulse, .spinner, .loading, .running-app-icon, .lucide-hourglass, [role="progressbar"], [aria-busy="true"], [data-testid*="loading"]';
   const visible = el => !el.closest('style, script, ' + placeholder) && el.getBoundingClientRect().height >= 16 &&
     el.checkVisibility({visibilityProperty:true, opacityProperty:true});
   let disconnected = false;
   const indicatorSelector = '[data-testid="disconnected-indicator"], .disconnected-gradient, [aria-label="App disconnected"], [aria-label="Reconnect to app"]';
   const statusSelector = '[role="alert"], [role="dialog"], [role="status"], .marimo-error, h1, h2';
   const missingKernel = el => el && !el.closest('.marimo-cell') && /kernel not found/i.test(el.textContent) && el.checkVisibility();
   const checkConnection = records => {
     if (!embedded || disconnected) return;
     let indicator, missing;
     const scan = node => {
       indicator = node.matches?.(indicatorSelector) || node.querySelector?.(indicatorSelector);
       missing = !indicator && (missingKernel(node.closest?.(statusSelector)) ||
         [...node.querySelectorAll?.(statusSelector) ?? []].some(missingKernel));
       return indicator || missing;
     };
     if (!records?.length) scan(document);
     else for (const record of records) {
       const el = record.target?.nodeType === 3 ? record.target.parentElement : record.target;
       if (el?.matches?.(indicatorSelector)) { indicator = true; break; }
       if (el && (missingKernel(el.closest?.(statusSelector)) ||
           (el.childElementCount < 3 && /^kernel not found[.!]?$/i.test(el.textContent.trim()) && missingKernel(el)))) {
         missing = true;
         break;
       }
       for (const node of record.addedNodes) {
         if (node.nodeType === 1 && (scan(node) || (node.childElementCount < 3 && (missing = missingKernel(node))))) break;
       }
       if (indicator || missing) break;
     }
     if (!indicator && !missing) return;
     disconnected = true;
     stopChecking();
     parent.postMessage({type:'lh-marimo-disconnected', reason:missing ? 'Kernel not found' : 'App disconnected'}, '*');
   };
   const hasText = container => {
     const text = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
     for (let node; (node = text.nextNode());) {
       const value = node.data.trim();
       if (value && !/^(?:loading|running|connecting|initializing|kernel not found|app disconnected|[⌛⏳]\uFE0F?)(?:[.…]+)?$/i.test(value) &&
           node.parentElement && visible(node.parentElement)) return true;
     }
     return false;
   };
   const hydrated = chart => {
     const shadow = chart.shadowRoot;
     if (!shadow) return false;
     const selector = chart.localName === 'marimo-plotly' ? '.main-svg' : chart.localName === 'marimo-vega' ? 'canvas, svg' : 'canvas, svg, input, button, select, [role="slider"], img, a, [tabindex]';
     for (const mark of shadow.querySelectorAll(selector)) {
       if (visible(mark)) return true;
     }
     return chart.localName === 'marimo-anywidget' && hasText(shadow);
   };
   let chartChanges;
   const watchChart = chart => {
     const shadow = chart.shadowRoot;
     if (shadow) {
       // Body mutations do not include lazy hydration in shadow roots.
       chartChanges ??= new MutationObserver(schedule);
       chartChanges.observe(shadow, {childList:true, subtree:true, characterData:true, attributes:true});
     } else if (!customElements.get(chart.localName)) {
       customElements.whenDefined(chart.localName).then(schedule);
     } else resize.observe(chart);
   };
   const checkPainted = () => {
     if (disconnected || app.getBoundingClientRect?.().height < 16 || document.querySelector?.('.running-app-icon, [data-testid="loading-indicator"]')) return false;
     const cells = app.querySelectorAll('.marimo-cell, [id^="cell-"]');
     let pendingChart = false;
     for (const cell of cells) {
       for (const chart of cell.querySelectorAll('marimo-plotly, marimo-vega, marimo-anywidget')) {
         if (!chart.checkVisibility()) continue;
         if (hydrated(chart)) return true;
         pendingChart = true;
         watchChart(chart);
       }
     }
     // Introductory text can mount while the chart cell is still running.
     if (pendingChart) return false;
     for (const cell of cells) {
       for (const el of cell.querySelectorAll('canvas, svg:not(.lucide), img, table, input, select, button')) {
         if (visible(el) && !el.querySelector(placeholder)) return true;
       }
       if (hasText(cell)) return true;
     }
     return false;
   };
   // A paint hint is not completion: introductory text and placeholders may paint before
   // the kernel or a lazy chart module finishes. Check the pinned run-mode DOM for all
   // visible initial outputs; the parent owns the hard deadline and retry UI.
   let settleTimer, confirmation, cutoff, lateTimer, late = false;
   const stopChecking = () => {
     clearInterval(settleTimer);
     clearTimeout(cutoff);
     clearTimeout(confirmation);
     clearTimeout(lateTimer);
     chartChanges?.disconnect();
   };
   const checkSettled = () => {
     if (!app?.isConnected || !painted || disconnected) return false;
     // Explicit cell execution is meaningful even when an output is zero-height.
     if (app.querySelector('.marimo-cell[aria-busy="true"]')) return false;
     const busy = document.querySelectorAll('.running-app-icon, [data-testid="loading-indicator"]');
     if ([...busy].some(el => el.checkVisibility())) return false;
     if ([...app.querySelectorAll(placeholder)].some(el => el.checkVisibility() && el.getBoundingClientRect().height > 0)) return false;
     const failed = app.querySelector('.marimo-cell.has-error');
     if (failed) {
       report(failed.innerText || 'A notebook cell failed. Retry or review the source.');
       settled = true; stopChecking(); return false;
     }
     let visibleChart = false;
     for (const chart of app.querySelectorAll('marimo-plotly, marimo-vega, marimo-anywidget')) {
       // Collapsed optional outputs are not required for initial readiness.
       if (!chart.checkVisibility()) continue;
       if (!hydrated(chart)) { watchChart(chart); return false; }
       visibleChart = true;
     }
     // The visible marks above already prove paint; don't scan the same shadow trees twice.
     return visibleChart ? app.getBoundingClientRect().height >= 16 : checkPainted();
   };
   const checkInitialCompletion = () => {
     if (settled || disconnected || !embedded || isParked) return;
     if (!checkSettled()) {
       clearTimeout(confirmation);
       confirmation = undefined;
       return;
     }
     confirmation ??= setTimeout(() => {
       confirmation = undefined;
       if (settled || disconnected || isParked || !checkSettled()) return;
       settled = true;
       stopChecking();
       parent.postMessage({type:'lh-marimo-settled'}, '*');
     }, 250);
   };
   const checkOutput = () => {
     if (isParked || settled || disconnected) return;
     if (!painted && app) {
       if (frame) cancelAnimationFrame(frame);
       measure();
     } else checkInitialCompletion();
   };
   // After the fallback deadline, a late mutation may be the only signal
   // available in a background iframe where animation frames are suspended.
   const scheduleLateCheck = () => {
     if (!late || settled || disconnected || isParked || painted || lateTimer !== undefined) return;
     lateTimer = setTimeout(() => {
       lateTimer = undefined;
       checkOutput();
     }, 100);
   };
   if (embedded) {
     settleTimer = setInterval(checkOutput, 500);
     cutoff = setTimeout(() => {
       clearInterval(settleTimer);
       late = true;
       scheduleLateCheck();
     }, 45_000);
   }
   const pointers = new Set();
   let graceUntil = 0, shrinkTimer, candidate, stableAt;
   const cancelShrink = () => {
     clearTimeout(shrinkTimer);
     shrinkTimer = candidate = undefined;
   };
   if (inline) {
     const clearPointers = () => {
       if (!pointers.size) return;
       pointers.clear();
       graceUntil = performance.now() + 350;
       schedule();
     };
     addEventListener('pointerdown', e => {
       pointers.add(e.pointerId);
       cancelShrink();
     }, true);
     const release = e => {
       if (!pointers.delete(e.pointerId) || pointers.size) return;
       graceUntil = performance.now() + 350;
       schedule();
     };
     addEventListener('pointerup', release, true);
     addEventListener('pointercancel', release, true);
     addEventListener('pointermove', e => { if (pointers.size && e.buttons === 0) clearPointers(); }, true);
     addEventListener('blur', clearPointers);
   }
   let restoringInline = false;
   const measure = (force = false) => {
     frame = 0;
     if (!app || isParked) return;
     if (!painted && checkPainted()) {
       painted = true;
       clearTimeout(lateTimer);
       parent.postMessage({type:'lh-marimo-painted'}, '*');
       if (!inline) resize.disconnect();
       checkInitialCompletion();
     }
     if (!inline || layoutState.expanded || restoringInline) return;
     const height = Math.ceil(Math.max(app.scrollHeight, app.getBoundingClientRect().height));
     const delta = height - last;
     if ((!painted && height < 60) || height === last || (!force && (delta > 0 ? delta < 2 : -delta < 8))) {
       if (height !== candidate) cancelShrink();
       return;
     }
     // Reactive outputs can briefly stack old and new charts. Hold both directions during scrubbing.
     if (last && pointers.size) return;
     if (last && ((!force && height < last) || (graceUntil && performance.now() < graceUntil))) {
       const now = performance.now();
       if (height !== candidate) {
         cancelShrink();
         candidate = height;
         stableAt = Math.max(now + 300, graceUntil);
       }
       if (document.querySelector?.('.running-app-icon, .marimo-cell[aria-busy="true"]')) stableAt = Math.max(stableAt, now + 300);
       if (now < stableAt) {
         shrinkTimer ??= setTimeout(() => {
           shrinkTimer = undefined;
           if (frame) cancelAnimationFrame(frame);
           measure();
         }, stableAt - now);
         return;
       }
     }
     cancelShrink();
     last = height;
     parent.postMessage({type:'lh-marimo-resize', height}, '*');
   };
   const schedule = () => {
     if (isParked) return;
     if (painted) checkInitialCompletion();
     else scheduleLateCheck();
     if (embedded && !frame && (!painted || inline)) frame = requestAnimationFrame(() => measure());
   };
   const resize = new ResizeObserver(schedule);
   new MutationObserver(records => {
     for (const record of records) {
       if (!isParked) for (const node of record.addedNodes) inspect(node);
       if (record.removedNodes?.length) {
         for (const widget of formulaWidgets) if (!widget.isConnected) formulaWidgets.delete(widget);
         if (composed.rows.length && !isParked && [...record.removedNodes].some(node =>
           node.matches?.('marimo-plotly') || node.querySelector?.('marimo-plotly'))) compose();
       }
       if (isParked) {
         const error = record.target?.closest?.('.marimo-cell.has-error') ||
           [...record.addedNodes].find(node => node.matches?.('.marimo-cell.has-error') || node.querySelector?.('.marimo-cell.has-error'));
         if (error) report(error.innerText || 'A notebook cell failed.');
       }
     }
     // React mounts #App after DOMContentLoaded inside a zero-height shell.
     if (!app?.isConnected) {
       app = document.getElementById('App');
       if (app && embedded && (inline || !painted)) resize.observe(app);
       schedule();
     } else if (!painted) schedule();
     else if (!settled) checkInitialCompletion();
     checkConnection(records);
   }).observe(document.body, {childList:true, subtree:true, characterData:true,
     attributeFilter:['aria-busy','hidden','class','aria-label','data-testid','role']});
   checkConnection();
   inspect(document.body);
   if (!embedded) return;
   addEventListener('keydown', event => {
     if (event.key !== 'Escape') return;
     if (!layoutState.expanded && event.defaultPrevented) return;
     const popup = 'dialog[open], [role="dialog"], [role="listbox"], select, [aria-expanded="true"], input[list], input[aria-haspopup], [contenteditable][aria-haspopup]';
     if (event.composedPath().some(node => node.matches?.(popup))) return;
     parent.postMessage({type:'lh-marimo-escape'}, '*');
   }, true);
   // In full screen, arrow keys move between lessons unless a control wants them.
   addEventListener('keydown', event => {
     if (!layoutState.expanded || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !/^Arrow(Left|Right)$/.test(event.key)) return;
     const takesKeys = 'input, textarea, select, audio, video, canvas, [contenteditable], [tabindex="0"], [role="slider"], [role="tab"], [role="radio"], [role="listbox"], [role="option"]';
     if (!event.composedPath().some(node => node.matches?.(takesKeys))) parent.postMessage({type:'lh-marimo-step', step:event.key === 'ArrowLeft' ? -1 : 1}, '*');
   });
   // CSP does not cover navigation: an external link would load inside this frame.
   addEventListener('click', event => {
     const link = event.composedPath().find(node => node.matches?.('a[href], area[href]'));
     if (link && /^https?:$/.test(new URL(link.href, location.href).protocol) && new URL(link.href, location.href).origin !== location.origin) event.preventDefault();
   }, true);
   let relayouting = false, timers = [];
   const remeasure = () => {
     if (isParked || relayouting || (!inline && painted)) return;
     for (const timer of timers) clearTimeout(timer);
     timers = [0, 100, 280].map(ms => setTimeout(() => {
       if (frame) cancelAnimationFrame(frame);
       measure(true);
     }, ms));
   };
   let width = window.innerWidth;
   addEventListener('resize', () => {
     // Host auto-height writes resize this window too. Only width changes need forced layout.
     if (isParked || (width !== undefined && width === window.innerWidth)) return;
     width = window.innerWidth;
     for (const target of document.querySelectorAll('marimo-plotly')) queuePlot(target, target.getBoundingClientRect().width);
     remeasure();
   });
   addEventListener('message', e => {
     if (!fromParent(e) || relayouting) return;
     const data = e.data;
     if (data?.type === 'lh-marimo-parked') {
       isParked = true;
       stopPlaying?.();
       cancelShrink();
       pointers.clear();
       for (const timer of timers) clearTimeout(timer);
       clearTimeout(confirmation);
       clearTimeout(lateTimer);
       confirmation = lateTimer = undefined;
       if (frame) cancelAnimationFrame(frame);
       if (plotFrame) cancelAnimationFrame(plotFrame);
       frame = plotFrame = 0;
       pendingPlots.clear();
       for (const host of [document, ...[...document.querySelectorAll('*')].flatMap(node => node.shadowRoot ?? [])]) {
         for (const media of host.querySelectorAll('audio, video')) media.pause();
         for (const button of host.querySelectorAll('.play-slider-btn:has(rect)')) button.click();
       }
       return;
     }
     const resumed = data?.type === 'lh-marimo-resumed';
     if (resumed) {
       if (!isParked) return;
       isParked = false;
       width = window.innerWidth;
       for (const widget of document.querySelectorAll(widgets)) install(widget);
       refitFormulas();
       checkInitialCompletion();
     } else if (data?.type !== 'lh-marimo-layout' && data?.type !== 'lh-marimo-relayout') return;
     const collapsing = data.type === 'lh-marimo-layout' && layoutState.expanded && !data.expanded;
     if (data.type === 'lh-marimo-layout') {
       layoutState = {expanded:!!data.expanded, availableHeight:Number(data.availableHeight) || 0};
       if (layoutState.expanded) cancelShrink();
       fitted = {key:''};
       // Leave room for the header, controls and caption around a drag board.
       if (layoutState.expanded) root.style.setProperty('--lh-board-height', Math.max(320, layoutState.availableHeight - 230) + 'px');
       else root.style.removeProperty('--lh-board-height');
     }
     if (isParked) return;
     for (const target of document.querySelectorAll('marimo-plotly')) {
       queuePlot(target, target.getBoundingClientRect().width);
     }
     if (document.querySelector('marimo-vega')) {
       relayouting = true;
       try { window.dispatchEvent(new Event('resize')); }
       finally { relayouting = false; }
     }
     if (resumed) {
       frame = requestAnimationFrame(() => measure(true));
     } else if (collapsing) {
       restoringInline = true;
       // The queued plot pass restores the inline reservation before we read the app height.
       requestAnimationFrame(() => requestAnimationFrame(() => {
         restoringInline = false;
         if (frame) cancelAnimationFrame(frame);
         measure(true);
       }));
     } else if (data.type === 'lh-marimo-relayout') remeasure();
   });
   // Plotly leaves raw TeX in charts drawn before marimo's MathJax script loads. Script load events don't bubble.
   document.addEventListener('load', async event => {
     if (event.target.localName !== 'script' || !event.target.src.endsWith('/mathjax/tex-mml-svg.js')) return;
     await window.MathJax?.startup?.promise;
     for (const target of document.querySelectorAll('marimo-plotly')) {
       const plot = target.shadowRoot?.querySelector('.js-plotly-plot');
       const raw = [...plot?.querySelectorAll('text[data-math="N"]') ?? []].some(node =>
         /\$[^$]+\$/.test(node.dataset.unformatted ?? '') && !node.parentNode.querySelector('[data-math="Y"]'));
       if (raw) await window.Plotly?.redraw?.(plot);
     }
   }, true);
   if (app) resize.observe(app);
   schedule();
 };
 if (document.readyState === 'loading') addEventListener('DOMContentLoaded', init, {once:true});
 else init();
})();</script>'''

def installed_packages():
    return sorted({name.lower() for d in distributions() if (name := d.name)})

packages = installed_packages()

def health(request):
    global packages
    if request.query_params.get('refresh') == '1':
        packages = installed_packages()
    state = dict(ok=True, marimoVersion=marimo.__version__, packages=packages, pid=os.getpid())
    if hmac.compare_digest(request.headers.get('x-lh-secret', '').encode(), SECRET.encode()):
        worker = VALIDATOR.standby
        proc = VALIDATOR.active.get(worker)
        state.update(validatorCount=len(VALIDATOR.active),
            standbyPid=proc.pid if proc and worker.log.tail.endswith((b'READY\n', b'READY\r\n')) else None)
    return JSONResponse(state,
        headers={'X-LH-Instance': hashlib.sha256(SECRET.encode()).hexdigest()})

# Install the same guard before the notebook, while keeping its __main__ semantics.
VALIDATOR_RUNNER = ${JSON.stringify(OFFLINE_PY)} + r'''
import sys
def _accept_once():
    import json, os, threading, time
    deadline = float(sys.argv[1])
    stop = threading.Timer(max(0, deadline - time.monotonic()), os._exit, (0,))
    stop.daemon = True
    stop.start()
    import marimo, numpy, plotly.graph_objects, plotly.io, wigglystuff, marimo._output.mpl
    print('READY', flush=True)
    # No pending synchronous read during Windows DLL initialization. The final
    # newline commits the job; an incomplete write can never run user code.
    if os.name == 'nt':
        import _winapi, msvcrt
        handle = msvcrt.get_osfhandle(0)
        while not _winapi.PeekNamedPipe(handle, 0)[0]:
            time.sleep(.01)
    line = sys.stdin.buffer.readline()
    if not line.endswith(b'\n') or time.monotonic() >= deadline:
        os._exit(0)
    stop.cancel()
    job = json.loads(line)
    with open(os.devnull, 'rb') as null:
        os.dup2(null.fileno(), 0)
    os.chdir(job['cwd'])
    sys.argv = [sys.argv[0], job['path'], job['notes'], job['receipt'], job['token']]

if len(sys.argv) == 2:
    _accept_once()
''' + ${JSON.stringify(VALIDATOR_RUNNER_PY)}

def spawn_validator(directory, log, args, standby):
    env = {k:v for k,v in os.environ.items() if not SENSITIVE.search(k)}
    env.update(MPLBACKEND='Agg', PYTHONIOENCODING='utf-8', OMP_NUM_THREADS='1',
        OPENBLAS_NUM_THREADS='1', MKL_NUM_THREADS='1', NUMEXPR_NUM_THREADS='1',
        VECLIB_MAXIMUM_THREADS='1', BLIS_NUM_THREADS='1')
    runner = directory / '_lh_offline_runner.py'
    runner.write_text(VALIDATOR_RUNNER, encoding='utf-8')
    with _offline_allow_process():
        return subprocess.Popen([sys.executable, '-I', '-X', 'utf8', str(runner), *args], cwd=directory, env=env,
            stdin=subprocess.PIPE if standby else subprocess.DEVNULL, bufsize=0,
            stdout=log, stderr=log, start_new_session=os.name != 'nt')

${VALIDATOR_CLEANUP_PY}

class _Validators:
    def __init__(self):
        self.lock = threading.Lock()
        self.closed = False
        self.active = {}
        self.standby = None

    def _spawn(self, path=None, args=None):
        # Hold the registry lock through Popen: shutdown can never snapshot a
        # partially launched worker. Its stack owns the directory until exit.
        worker = ExitStack()
        self.active[worker] = None
        try:
            worker.log = _LogTail()
            with worker.log.writer:
                if path is None:
                    directory = Path(worker.enter_context(tempfile.TemporaryDirectory()))
                    worker.deadline = time.monotonic() + 45
                    args = [str(worker.deadline)]
                else:
                    directory = path.parent
                proc = worker.enter_context(spawn_validator(directory, worker.log, args, path is None))
                worker.callback(kill_validator, proc)
                self.active[worker] = proc
                return worker
        except BaseException:
            self._close(worker)
            raise

    def _close(self, worker):
        if self.standby is worker:
            self.standby = None
        worker.close()
        del self.active[worker]

    def _prepare(self):
        with self.lock:
            if self.closed or self.standby or len(self.active) >= 2:
                return
            worker = self.standby = self._spawn()
            proc = self.active[worker]
        proc.wait()
        with self.lock:
            if self.standby is worker:
                self._close(worker)

    def start(self, stack, path, notes, receipt, token):
        with self.lock:
            if self.closed:
                raise RuntimeError('Validator is shutting down')
            worker = self.standby
            if worker:
                proc = self.active[worker]
                alive = proc.poll() is None and time.monotonic() < worker.deadline - .1
                if alive and worker.log.tail.endswith((b'READY\n', b'READY\r\n')):
                    self.standby = None
                    payload = json.dumps(dict(path=str(path), notes=str(notes), receipt=str(receipt),
                        token=token, cwd=str(path.parent))).encode() + b'\n'
                    # Unbuffered, single write. Only a broken pipe or a short
                    # write proves that the terminating newline was not sent.
                    try:
                        sent = proc.stdin.write(payload)
                    except BrokenPipeError:
                        sent = 0
                    except OSError:
                        self._close(worker)
                        raise
                    if sent != len(payload):
                        self._close(worker)
                        worker = None
                else:
                    if not alive or len(self.active) >= 2:
                        self._close(worker)
                    worker = None
            if worker is None:
                worker = self._spawn(path, [str(path), str(notes), str(receipt), token])
            stack.callback(self.release, worker)
            return self.active[worker], worker.log

    def release(self, worker):
        with self.lock:
            if worker in self.active:
                self._close(worker)
            if not self.closed and not self.standby and len(self.active) < 2:
                threading.Thread(target=self._prepare, daemon=True).start()

    def shutdown(self):
        with self.lock:
            self.closed = True
            for worker in list(self.active):
                self._close(worker)
        if _UNCERTAIN_VALIDATOR_CLEANUP.is_set():
            raise RuntimeError('Could not verify cleanup of managed validators')

if __name__ == '__main__':
    VALIDATOR = _Validators()
    atexit.register(VALIDATOR.shutdown)

${KERNEL_STARTUP_PY}
if sys.platform == 'win32':
    try:
        from marimo._runtime.runtime import Kernel
        _serialize_startup(Kernel)
    except (ImportError, AttributeError, TypeError):
        sys.stderr.write('[lh-marimo] kernel startup guard unavailable\n')

def dry_run(code, timeout, lease):
    with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
        path = Path(tmp) / 'visualizer.py'
        path.write_bytes(code.encode('utf-8'))
        notes, receipt = path.with_name('_lh_notes.json'), path.with_name('_lh_receipt')
        token = secrets.token_hex(24)
        proc, log = VALIDATOR.start(stack, path, notes, receipt, token)
        lease.bind(proc)
        try:
            proc.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            if not notes.exists() or not receipt.exists() or receipt.read_bytes() != token.encode():
                return f'Notebook validation timed out after {timeout:g} seconds'
            return None
        if not receipt.exists() or receipt.read_bytes() != token.encode():
            if proc.returncode:
                return log.finish() or f'Python exited {proc.returncode}'
            return 'Notebook validation exited without a valid completion receipt'
        try:
            lease.report.update(json.loads(notes.read_text(encoding='utf-8')))
        except (OSError, ValueError):
            pass

async def source_request(request):
    if not hmac.compare_digest(request.headers.get('x-lh-secret', '').encode(), SECRET.encode()):
        return JSONResponse({'ok':False},status_code=403)
    if not ADMISSION.acquire(blocking=False):
        return JSONResponse({'error':'Validation busy; retry shortly'},status_code=429,headers={'Retry-After':'1'})
    try:
        data = await limited_json(request)
        if request.url.path.endswith('/normalize'):
            code, notices = normalize_source(data['code'])
            if len(code.encode()) > MAX_SOURCE_BYTES:
                raise HTTPException(413, 'Normalized notebook too large')
            return JSONResponse(dict(code=code, normalized=notices))
        return await validate(request,data)
    except HTTPException as exc:
        return JSONResponse({'error':str(exc.detail)}, status_code=exc.status_code)
    except (ValueError, TypeError, SyntaxError, RecursionError) as exc:
        return JSONResponse({'error':str(exc)[:1500]},status_code=400)
    finally:
        ADMISSION.release()

def brief_failure(text, code):
    """The error and the lesson line that caused it. The full traceback costs tokens and says no more."""
    found = list(re.finditer(r'(?m)^\s*((?:\w+\.)*\w*(?:Error|Exception|Interrupt|Iteration|Exit|Warning)\b(?::.*)?)$', text))
    if not found:
        return text[-1500:]
    message = re.sub(r'\s*\n\s*', '\n', text[found[-1].start():].strip())[:600]
    helpers = [(n.lineno, n.end_lineno) for n in ast.walk(ast.parse(code)) if isinstance(n, ast.FunctionDef) and n.name.startswith('lh_')]
    lines = [int(n) for n in re.findall(r'visualizer\.py", line (\d+)', text)]
    lines = [n for n in lines if n <= len(code.splitlines()) and not any(a <= n <= b for a, b in helpers)]
    at = code.splitlines()[lines[-1] - 1].strip() if lines else ''
    return message + (f'\nAt: {at[:240]}' if at and at != 'app.run()' else '')

NOTHING_SHOWN = 'Authoring rule [nothing-shown]: No cell ends with something to show. Put the chart or text on the last line of its cell.'

def audit_layout_quality(tree):
    errors = []
    warnings = []
    canvas_ctors = {'GridDraw', 'EdgeDraw', 'ScatterWidget', 'HeatmapSelect', 'ChartPuck', 'BezierCurve', 'SplineDraw'}
    widget_ctors = canvas_ctors | {'TangleLatex', 'TangleDistribution'}
    widget_reads = {'value', 'values', 'dots', 'lines', 'links', 'data_as_X_y', 'points', 'pinned_cell', 'params', 'x', 'y'}
    control_ctors = widget_ctors | {'slider', 'range_slider', 'number', 'matrix', 'anywidget', 'dropdown', 'radio', 'checkbox'}
    widget_vars = set()
    canvas_vars = set()
    matrix_vars = set()
    plotly_vars = set()
    has_left_pane = False
    has_right_pane = False
    has_tabs = False
    has_controls = False
    has_contour = False
    has_heatmap = False
    has_sklearn_predict = False
    plotly_calls = 0
    cells = [n for n in tree.body if isinstance(n, ast.FunctionDef) and any(
        isinstance(d, ast.Attribute) and d.attr == 'cell' or (isinstance(d, ast.Call) and isinstance(d.func, ast.Attribute) and d.func.attr == 'cell')
        for d in n.decorator_list
    )]

    def _cname(call):
        return call.func.id if isinstance(call.func, ast.Name) else (call.func.attr if isinstance(call.func, ast.Attribute) else '')

    def _is_dynamic_bound(expr):
        for sub in ast.walk(expr):
            if isinstance(sub, ast.Call) and _cname(sub) in ('min', 'max'):
                if any(isinstance(a, ast.Call) and _cname(a) == 'len' for a in ast.walk(sub)):
                    continue
                return True
        return False

    def _displays_bare_var(node, wname):
        if isinstance(node, ast.Name):
            return node.id == wname
        if isinstance(node, (ast.List, ast.Tuple)):
            return any(_displays_bare_var(e, wname) for e in node.elts)
        if isinstance(node, ast.Dict):
            return any(_displays_bare_var(v, wname) for v in node.values if v is not None)
        if isinstance(node, ast.IfExp):
            return _displays_bare_var(node.body, wname) or _displays_bare_var(node.orelse, wname)
        if isinstance(node, ast.Call) and _cname(node) in ('hstack', 'vstack', 'style', 'tabs', 'lh_pane'):
            return any(_displays_bare_var(a, wname) for a in node.args)
        return False

    for fn in cells:
        for node in ast.walk(fn):
            if isinstance(node, ast.Assign):
                is_widget = is_canvas = is_matrix = is_plotly = False
                for sub in ast.walk(node.value):
                    if isinstance(sub, ast.Call):
                        name = _cname(sub)
                        if name in widget_ctors: is_widget = True
                        if name in canvas_ctors: is_canvas = True
                        row = sub.args[0].elts[0] if sub.args and isinstance(sub.args[0], ast.List) and sub.args[0].elts else None
                        if isinstance(sub.func, ast.Attribute) and sub.func.attr == 'matrix' and not (isinstance(row, ast.List) and len(row.elts) > 4):
                            is_widget = is_canvas = is_matrix = True
                        if name == 'lh_plotly': is_plotly = True
                for tgt in node.targets:
                    if isinstance(tgt, ast.Name):
                        if is_widget: widget_vars.add(tgt.id)
                        if is_canvas: canvas_vars.add(tgt.id)
                        if is_matrix: matrix_vars.add(tgt.id)
                        if is_plotly: plotly_vars.add(tgt.id)
            if isinstance(node, ast.Call):
                cname = _cname(node)
                if cname in control_ctors: has_controls = True
                if cname == 'tabs': has_tabs = True
                elif cname == 'Contour': has_contour = True
                elif cname == 'Heatmap': has_heatmap = True
                elif cname == 'predict': has_sklearn_predict = True
                elif cname == 'lh_pane':
                    side = next((a.value for a in node.args[1:2] if isinstance(a, ast.Constant)), None) or next((k.value.value for k in node.keywords if k.arg == 'side' and isinstance(k.value, ast.Constant)), 'left')
                    if side == 'left':
                        has_left_pane = True
                        w_kw = next((k.value.value for k in node.keywords if k.arg == 'width' and isinstance(k.value, ast.Constant) and isinstance(k.value.value, str)), '')
                        m_px = re.fullmatch(r'(\d+(?:\.\d+)?)px', w_kw.strip())
                        if m_px and float(m_px.group(1)) < 240 and any(isinstance(sub, ast.Name) and sub.id in matrix_vars for sub in ast.walk(node)):
                            warnings.append(f"Layout note [matrix-rail-width]: Matrix rail width='{w_kw}' is narrow; use >= 260px so matrix entries feel proportional beside paired charts.")
                    elif side == 'right':
                        has_right_pane = True
                elif cname == 'lh_plotly':
                    plotly_calls += 1
                elif cname in ('update_xaxes', 'update_yaxes'):
                    for kw in node.keywords:
                        if kw.arg == 'range' and _is_dynamic_bound(kw.value):
                            errors.append(f"Layout rule [locked-axes]: Dynamic min/max axis range in {cname}(range=...) causes scrubbing jitter. Lock constant numeric bounds (e.g. range=[0, 10]).")
                elif cname == 'accordion':
                    if any((isinstance(sub, ast.Name) and sub.id == 'FormulaAnimation') or (isinstance(sub, ast.Call) and _cname(sub) == 'FormulaAnimation') for sub in ast.walk(node)):
                        errors.append("Layout rule [expanded-derivations]: Keep FormulaAnimation expanded below the fold instead of hiding it inside mo.accordion (reserve accordions for raw data tables).")
                elif cname == 'hstack' and node.args and isinstance(node.args[0], (ast.List, ast.Tuple)):
                    p_heights = []
                    for elt in node.args[0].elts:
                        for sub in ast.walk(elt):
                            if isinstance(sub, ast.Call) and _cname(sub) == 'lh_plotly':
                                h_val = next((k.value.value for k in sub.keywords if k.arg == 'height' and isinstance(k.value, ast.Constant) and isinstance(k.value.value, (int, float))), None)
                                if h_val is None and len(sub.args) >= 2 and isinstance(sub.args[1], ast.Constant) and isinstance(sub.args[1].value, (int, float)):
                                    h_val = sub.args[1].value
                                p_heights.append(float(h_val if h_val is not None else 360))
                                break
                    if len(p_heights) >= 2 and (max(p_heights) - min(p_heights)) > 10:
                        errors.append(f"Layout rule [paired-chart-heights]: Side-by-side lh_plotly charts in mo.hstack have mismatched heights ({int(min(p_heights))} vs {int(max(p_heights))}); pass the same height=... to both so baselines align cleanly.")
                elif cname == 'style' and node.args:
                    first_arg = node.args[0]
                    wraps_plotly = (
                        (isinstance(first_arg, ast.Call) and _cname(first_arg) == 'lh_plotly')
                        or (isinstance(first_arg, ast.Name) and first_arg.id in plotly_vars)
                    )
                    if wraps_plotly:
                        for kw in node.keywords:
                            val = kw.value.value if isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str) else ''
                            if kw.arg in ('width', 'max_width') and re.search(r'\d+px\b', val):
                                errors.append(f"Layout rule [fluid-charts]: Do not cap lh_plotly(...) with fixed pixel {kw.arg}='{val}'; let charts expand fluidly (widths='equal' or flex='1 1 0') to fill available horizontal space.")
                            elif kw.arg == 'flex' and re.match(r'\s*0\b', val):
                                errors.append(f"Layout rule [fluid-charts]: Do not cap lh_plotly(...) with flex='{val}'; use flex='1 1 0' or mo.hstack(..., widths='equal') so charts fill wide screens without right-side dead space.")

    any_paired_row = False
    for fn in cells:
        has_paired_row = any(
            isinstance(c, ast.Call) and _cname(c) == 'hstack' and c.args and isinstance(c.args[0], (ast.List, ast.Tuple))
            and sum(1 for elt in c.args[0].elts if any(isinstance(sub, ast.Call) and _cname(sub) == 'lh_plotly' for sub in ast.walk(elt))) >= 2
            for c in ast.walk(fn)
        )
        any_paired_row = any_paired_row or has_paired_row
        if has_paired_row:
            top_margins = []
            for c in ast.walk(fn):
                if isinstance(c, ast.Call) and _cname(c) == 'update_layout':
                    m_kw = next((k.value for k in c.keywords if k.arg == 'margin'), None)
                    if isinstance(m_kw, ast.Call) and _cname(m_kw) == 'dict':
                        t_val = next((mk.value.value for mk in m_kw.keywords if mk.arg == 't' and isinstance(mk.value, ast.Constant) and isinstance(mk.value.value, (int, float))), None)
                        if t_val is not None:
                            top_margins.append(float(t_val))
                    elif isinstance(m_kw, ast.Dict):
                        for mk, mv in zip(m_kw.keys, m_kw.values):
                            if isinstance(mk, ast.Constant) and mk.value == 't' and isinstance(mv, ast.Constant) and isinstance(mv.value, (int, float)):
                                top_margins.append(float(mv.value))
            if len(top_margins) >= 2 and (max(top_margins) - min(top_margins)) > 12:
                errors.append(f"Layout rule [paired-top-margins]: Paired charts in the same row have mismatched top margins ({int(min(top_margins))} vs {int(max(top_margins))}); use the same margin t (e.g. t=72) on both figures so titles and gridlines align.")
        params = {a.arg for a in fn.args.args}
        used_widgets = params & canvas_vars
        if not used_widgets:
            continue
        read_in_cell = {node.value.id for node in ast.walk(fn) if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in used_widgets and node.attr in widget_reads}
        display_stmts = [s for s in fn.body if isinstance(s, ast.Expr)]
        for wname in sorted(read_in_cell):
            if any(_displays_bare_var(s.value, wname) for s in display_stmts):
                errors.append(f"Layout rule [no-widget-remount]: Widget '{wname}' is read and re-displayed in the same cell (causes remount jitter). Display '{wname}' in an upstream cell wrapped in lh_pane(..., 'left') and place reactive outputs in a downstream cell wrapped in lh_pane(..., 'right').")

    if canvas_vars and plotly_calls > 0 and not (has_left_pane and has_right_pane) and not has_tabs and not any_paired_row:
        for fn in cells:
            defs = {t.id for s in fn.body if isinstance(s, ast.Assign) for t in s.targets if isinstance(t, ast.Name) and t.id in canvas_vars}
            if defs and any(isinstance(s, ast.Expr) for s in fn.body):
                if not any(isinstance(c, ast.Call) and _cname(c) == 'lh_plotly' for c in ast.walk(fn)):
                    errors.append("Layout rule [side-by-side-panes]: Interactive widget cell and downstream chart cell are stacked vertically, creating dead space and vertical scroll. Wrap the upstream widget cell in lh_pane(..., 'left', width='...') and the downstream chart cell in lh_pane(..., 'right').")
                    break

    shown = 0
    for fn in cells:
        body = [s for s in fn.body if not isinstance(s, ast.Return)]
        last = body[-1] if body else None
        shown += isinstance(last, ast.Expr) and not isinstance(last.value, ast.Constant)
        if isinstance(last, ast.If):
            branches, node = [], last
            while isinstance(node, ast.If):
                branches.append(node.body)
                node = node.orelse[0] if len(node.orelse) == 1 and isinstance(node.orelse[0], ast.If) else branches.append(node.orelse)
            if any(b and isinstance(b[-1], ast.Expr) and isinstance(b[-1].value, ast.Call) and (_cname(b[-1].value).startswith('lh_') or ast.unparse(b[-1].value.func).startswith('mo.')) for b in branches):
                errors.append("Authoring rule [hidden-output]: A cell shows its last expression, but this one ends in an if, so nothing appears. Assign the result in each branch and put it on the last line.")
        for node in ast.walk(fn):
            if isinstance(node, ast.keyword) and node.arg == 'n_jobs' and not (isinstance(node.value, ast.Constant) and node.value.value in (1, None)):
                errors.append("Authoring rule [single-job]: Use n_jobs=1. Worker processes are blocked in lessons.")
            elif isinstance(node, ast.Attribute) and node.attr in ('cache', 'persistent_cache') and isinstance(node.value, ast.Name) and node.value.id == 'mo':
                warnings.append(f"Authoring note [no-cache]: Remove mo.{node.attr}. Compute slow results in an earlier cell that does not read the control.")
    if cells and not shown:
        warnings.insert(0, NOTHING_SHOWN)
    calls = [_cname(n) for fn in cells if not fn.body or not (isinstance(fn.body[0], ast.FunctionDef) and fn.body[0].name.startswith('lh_')) for n in ast.walk(fn) if isinstance(n, ast.Call)]
    if 'lh_title' in calls or 'lh_steps' in calls:
        views = sum(calls.count(name) for name in ('lh_plotly', 'lh_altair', 'lh_board', 'lh_compare', 'lh_steps', 'image', 'image_compare', *canvas_ctors, 'from_callback', 'ThreeWidget'))
        missing = [text for ok, text in (
            ('lh_title' in calls, 'lh_title with the question and its color-linked formula'),
            (views >= 2, 'a second linked view of the same state'),
            ('lh_metrics' in calls, 'live readings with lh_metrics')) if not ok]
        if missing:
            warnings.append('Lesson note [unfinished]: Still missing ' + '; '.join(missing) + '.')
        prose = sum(len(re.sub(r'\$\$.*?\$\$', '', part.value, flags=re.S)) for fn in cells for n in ast.walk(fn) if isinstance(n, ast.Call) and _cname(n) == 'md'
                    for part in ast.walk(n) if isinstance(part, ast.Constant) and isinstance(part.value, str))
        if prose > 700:
            warnings.append(f'Lesson note [wall-of-text]: {prose} characters of text push the instrument off the screen. Keep the question and one live sentence; move the rest to your chat reply.')

    if not has_controls:
        errors = [e for e in errors if '[locked-axes]' not in e]
    # A model sweep that never uses a control should not rerun on that control's every step.
    for fn in cells:
        params = {a.arg for a in fn.args.args}
        controls = {n.value.id for n in ast.walk(fn) if isinstance(n, ast.Attribute) and n.attr == 'value'
                    and isinstance(n.value, ast.Name) and n.value.id in params}
        loops = [n for n in ast.walk(fn) if isinstance(n, (ast.For, ast.ListComp))
                 and any(isinstance(c, ast.Call) and _cname(c) == 'fit' for c in ast.walk(n))]
        for control in sorted(controls) if loops else ():
            tainted, size = {control}, 0
            while size != len(tainted):
                size = len(tainted)
                for node in ast.walk(fn):
                    if isinstance(node, (ast.Assign, ast.AugAssign, ast.AnnAssign)) and node.value is not None and any(
                            isinstance(s, ast.Name) and s.id in tainted for s in ast.walk(node.value)):
                        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                        tainted |= {s.id for t in targets for s in ast.walk(t) if isinstance(s, ast.Name)}
            if any(not any(isinstance(s, ast.Name) and s.id in tainted for s in ast.walk(loop)) for loop in loops):
                warnings.append(f"Layout note [repeated-fits]: This cell refits a model sweep whenever '{control}' changes, but the sweep doesn't use it. Compute the sweep in its own upstream cell and only draw it here.")
                break
    for call in (n for n in ast.walk(tree) if isinstance(n, ast.Call) and _cname(n) == 'TangleLatex'):
        for spec in (d for d in ast.walk(call) if isinstance(d, ast.Dict)):
            items = {k.value: v.value for k, v in zip(spec.keys, spec.values) if isinstance(k, ast.Constant) and isinstance(v, ast.Constant)}
            step, digits = items.get('step'), items.get('digits', 1)
            if isinstance(step, (int, float)) and isinstance(digits, int) and abs(round(step, digits) - step) > 1e-12:
                warnings.append(f"Layout note [tangle-digits]: TangleLatex shows {digits} decimal(s) but moves in steps of {step}, so the equation and chart can disagree. Set digits to match step.")
    if has_contour and has_sklearn_predict and not has_heatmap:
        warnings.append("Layout note [discrete-contour]: Use discrete go.Heatmap(zsmooth=False) + binary (z == i) contours for classifier regions instead of go.Contour on class integers (which invents fake middle-class border slivers).")

    return list(dict.fromkeys(errors))[:4], list(dict.fromkeys(warnings))[:4]

async def validate(request,data):
    start = time.perf_counter()
    warnings = []
    def reply(**kwargs):
        return JSONResponse(dict(**kwargs, warnings=warnings, durationMs=round((time.perf_counter()-start)*1000)))
    stage = 'syntax'
    try:
        code = data['code'].removeprefix('\ufeff')
        if len(code.encode()) > ${MAX_CODE_BYTES}:
            raise ValueError('Notebook too large')
        tree = ast.parse(code)
        stage = 'marimo'
        notebook = parse_notebook(code)
        if not notebook or not notebook.valid or not notebook.cells or not _lh_apps(tree):
            raise ValueError('Expected import marimo, app = marimo.App(...) and @app.cell functions')
        engine = Linter()._rule_engine_for_file('visualizer.py')
        diagnostics = await engine.check_notebook(notebook, code)
        errors = []
        for d in diagnostics:
            if d.code == 'MF007':  # Markdown indentation has no effect on the lesson.
                continue
            target = errors if d.severity.value == 'breaking' else warnings
            target.append(f'{d.code} line {d.line}: {d.message}')
        if errors:
            raise ValueError('; '.join(errors))
        # Reject static layout violations before starting a Python subprocess.
        layout_errors, layout_warnings = audit_layout_quality(tree)
        warnings.extend(layout_warnings)
        if layout_errors:
            return reply(ok=False, stage='layout', error='; '.join(layout_errors))
        # A missing run guard would let Python silently skip every cell.
        if not any(_lh_guard(n) or (isinstance(n, ast.Expr) and isinstance(n.value, ast.Call)
                   and _lh_attr(n.value.func, 'app', 'run')) for n in tree.body):
            code += '\napp.run()\n'
        stage = 'runtime'
        timeout = min(12, max(0.1, float(data.get('timeoutSeconds', 12))))
        report = {}
        error = await run_connected(request, code, timeout, report)
        warnings.extend(f'Interaction note {note}' for note in report.get('notes', ()))
        if error:
            return reply(ok=False, stage=stage, error=brief_failure(error, code))
        if NOTHING_SHOWN in warnings:
            warnings.remove(NOTHING_SHOWN)
            return reply(ok=False, stage='layout', error=NOTHING_SHOWN)
        return reply(ok=True, sliders=report.get('tested', 0))
    except Exception as exc:
        return reply(ok=False, stage=stage, error=str(exc)[-1500:])

localized_scripts = _localized_scripts(static_dir, Path(__file__).parent / '_lh_marimo_assets', math_root=MATH_ROOT)

class SharedStatic(StaticFiles):
    def __init__(self, directory, *, immutable, **kwargs):
        super().__init__(directory=directory, **kwargs)
        self.immutable = immutable

    def lookup_path(self, path):
        local = localized_scripts.get(path.replace(os.sep, '/')) if self.directory == static_dir else None
        return (local, os.stat(local)) if local else super().lookup_path(path)

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        public = self.immutable and response.status_code in (200, 206, 304)
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable' if public else 'no-store'
        return response

static_assets = SharedStatic(static_dir, immutable=True)
math_assets = SharedStatic(sys.argv[4], immutable=True, check_dir=False)
notebooks_dir = str(Path(__file__).parent / 'notebooks')
notebooks = marimo.create_asgi_app(quiet=True, include_code=sys.argv[2]=='true', session_ttl=int(sys.argv[3]),
    show_tracebacks=True, html_head=BRIDGE_HTML, asset_url=asset_root).with_dynamic_directory(path='/nb', directory=notebooks_dir).build()
private = Starlette(routes=[
    Route('/lh-api/health', health),
    Route('/lh-api/validate', source_request, methods=['POST']),
    Route('/lh-api/normalize', source_request, methods=['POST']),
    Mount(asset_root, app=SharedStatic(static_dir, immutable=False)),
    Mount(MATH_ROOT, app=SharedStatic(sys.argv[4], immutable=False, check_dir=False)),
    Mount('/', app=notebooks),
])
# No bare-origin fallback: browser capability guards every notebook HTTP/WS endpoint.
app = Starlette(routes=[
    Mount(CAP_PATH, app=private), Mount(asset_root, app=static_assets), Mount(MATH_ROOT, app=math_assets),
])
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1'])
asgi_app = LocalPerimeter(app, origin='http://127.0.0.1:'+sys.argv[1])
${OWNER_SHUTDOWN_PY}
if __name__ == '__main__':
    config = uvicorn.Config(asgi_app, host='127.0.0.1', port=int(sys.argv[1]), log_level='warning', access_log=False, timeout_graceful_shutdown=2)
    serve_owned(uvicorn.Server(config), VALIDATOR, sys.stdin.buffer)
`;

const windows = process.platform === "win32";

export type PythonInstaller =
  | { kind: "uv"; executable: string }
  | { kind: "pip"; executable: string; prefixArgs: string[] };

export interface InstallerProbeOptions {
  disableUv?: boolean;
  platform?: NodeJS.Platform;
  probe?: (executable: string, args: string[]) => boolean;
}

function defaultProbe(executable: string, args: string[]) {
  const result = spawnSync(executable, args, { env: childEnvironment(process.env, true), windowsHide: true, stdio: "ignore", timeout: 4000 });
  return !result.error && result.status === 0;
}

export function resolvePythonInstaller(options: InstallerProbeOptions = {}): PythonInstaller | null {
  const isWin = (options.platform ?? process.platform) === "win32";
  const probe = options.probe ?? defaultProbe;

  if (!options.disableUv) {
    const uvName = isWin ? "uv.exe" : "uv";
    const uvCandidates = [
      join(homedir(), ".local", "bin", uvName),
      join(homedir(), ".cargo", "bin", uvName),
    ].filter(candidate => fs.existsSync(candidate));
    uvCandidates.push("uv");
    for (const executable of uvCandidates) {
      if (probe(executable, ["--version"])) return { kind: "uv", executable };
    }
  }

  const pyCandidates: Array<[string, string[]]> = isWin
    ? [["py", ["-3.13"]], ["py", ["-3.12"]], ["py", ["-3.11"]], ["py", ["-3.10"]], ["py", ["-3"]], ["python3", []], ["python", []]]
    : [["python3.13", []], ["python3.12", []], ["python3.11", []], ["python3.10", []], ["python3", []], ["python", []]];
  const check = ["-c", "import sys, venv, importlib.util; raise SystemExit(0 if sys.version_info >= (3, 10) and (importlib.util.find_spec('pip') or importlib.util.find_spec('ensurepip')) else 1)"];
  for (const [executable, prefixArgs] of pyCandidates) {
    if (probe(executable, [...prefixArgs, ...check])) return { kind: "pip", executable, prefixArgs };
  }
  return null;
}

async function freePort() {
  const socket = createServer();
  try {
    socket.listen(38421, "127.0.0.1");
    await once(socket, "listening");
  } catch {
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
  }
  const address = socket.address();
  socket.close();
  await once(socket, "close");
  if (!address || typeof address === "string") throw new Error("Failed to allocate a local port");
  return address.port;
}

export function killTree(child: ChildProcess, force: boolean) {
  let status: number | null = null, error: Error | undefined;
  const pid = child.pid;
  if (!pid) return { ok: false, exited: false, status, timedOut: false, error: new Error("Child PID unavailable") };
  try {
    if (windows) {
      const result = spawnSync(join(system32, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore", timeout: 2500 });
      status = result.status;
      error = result.error;
      if (status !== 0) child.kill("SIGKILL"); // fallback is not a tree-cleanup receipt
    } else {
      process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
      status = 0;
    }
  } catch (cause) { error ??= cause as Error; }
  const timedOut = (error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  const exited = processState(pid) === "dead";
  return { ok: !error && status === 0 && exited, exited, timedOut, status, error };
}

export class MarimoRuntime {
  private env: EnvPointer;
  private suspended = false;
  private uncertainDescendants = false;
  private expectedStop?: ChildProcess;
  private runningGeneration?: string;
  private launchedWith?: Pick<PluginSettings,"includeCode" | "sessionTtlSeconds">;
  private get python() { return envPython(this.directory, this.env.active); }
  private get marker() { return join(this.directory, this.env.active, ".lh-marimo-0.25.2-v2"); }
  private readonly secret = randomBytes(32).toString("hex");
  private server?: ChildProcess;
  private lastVerified = 0;
  private readonly instance = createHash("sha256").update(this.secret).digest("hex");
  private installer?: ChildProcess;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();
  private starting?: Promise<RuntimeStatus>;
  private state: RuntimeStatus;
  private finalized = false;
  private readonly onExit = () => {
    this.disposed = true;
    let killed = false;
    for (const role of ["server", "installer"] as const) {
      const child = this[role];
      if (!child) continue;
      const result = killTree(child, true);
      if (!result.ok) this.uncertainDescendants = true;
      if (result.exited) this[role] = undefined;
      killed = true;
    }
    this.state.phase = "idle";
    try {
      if (killed) this.activationLease?.verifyChildren();
      this.finalize();
    } catch { this.uncertainDescendants = true; } // retain for verified recovery
  };

  private finalize() {
    if (this.finalized || (this.activationLease && !this.safeToRelease)) return;
    this.activationLease?.();
    this.finalized = true;
    process.off("exit", this.onExit);
  }

  constructor(private readonly directory: string, private readonly onStatusChange?: (status: RuntimeStatus) => void,
    private settings: PluginSettings = DEFAULT_SETTINGS, private readonly installerOptions: InstallerProbeOptions = {},
    private readonly activationLease?: ActivationLease,
    // The plugin's built code directory, which contains the math/ assets.
    private readonly codeDirectory = join(process.cwd(), "dist")) {
    this.env = readEnvPointer(directory);
    const venvReady = fs.existsSync(this.python) && fs.existsSync(this.marker);
    let packageManager: "uv" | "pip" | null = null;
    if (venvReady) {
      try {
        const tag = fs.readFileSync(this.marker, "utf8").trim();
        if (tag === "uv" || tag === "pip") packageManager = tag;
      } catch {
        // Ignore unreadable legacy marker.
      }
    }
    this.state = { phase: "idle", port: null, baseUrl: null, venvReady, packageManager,
      marimoVersion: null, installedPackages: [], ...(this.env.pending ? { pendingPackages: this.env.packages } : {}), progressMessage: null, error: null };
    process.once("exit", this.onExit);
  }

  get status() { return this.state; }
  get stopped() { return !this.server && !this.installer && this.state.phase === "idle"; }
  get safeToRelease() { return this.stopped && !this.uncertainDescendants; }

  private forceStop(child: ChildProcess) {
    if (!child.pid) return;
    this.uncertainDescendants = true; // detached descendants may outlive even a successful tree kill
    killTree(child, true);
  }

  private recordHostExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null) {
    if (child.pid && (this.expectedStop !== child || code !== 73 || signal !== null)) this.uncertainDescendants = true;
    if (this.expectedStop === child) this.expectedStop = undefined;
  }

  private publish(patch: Partial<RuntimeStatus>) {
    this.state = { ...this.state, ...patch };
    this.state.restartRequired = !!this.launchedWith && ["starting","ready"].includes(this.state.phase) &&
      (this.launchedWith.includeCode !== this.settings.includeCode || this.launchedWith.sessionTtlSeconds !== this.settings.sessionTtlSeconds);
    if (!this.disposed) {
      // Notifications are downstream of the transaction; a faulty listener must not undo a committed pointer.
      try { this.onStatusChange?.(this.state); } catch { console.warn("Marimo runtime status notification failed"); }
    }
    return this.state;
  }

  private checkAlive() {
    if (this.disposed) throw new Error("Marimo runtime disposed");
    if (this.suspended) throw new Error("Trusted local Python is disabled");
  }

  private enqueue(action: () => Promise<RuntimeStatus>, signal?: AbortSignal, metadataOnly = false) {
    const result = this.queue.then(() => {
      if (metadataOnly) { if (this.disposed) throw new Error("Marimo runtime disposed"); }
      else this.checkAlive();
      signal?.throwIfAborted();
      return action();
    });
    this.queue = result.then(() => {}, error => {
      if (metadataOnly || this.disposed || this.suspended || this.state.phase === "ready") return;
      if (signal?.aborted) {
        if (this.state.phase === "bootstrapping") this.publish({ phase: "idle", progressMessage: null });
        return;
      }
      this.publish({ phase: "error", progressMessage: null, error: String(error) });
    });
    return result;
  }

  private recordSpawn(child: ChildProcess, record?: (pid?: number) => void) {
    try { record?.(child.pid); }
    catch (error) {
      child.once("error", () => {}); // ownership recording failed; do not leave the child running
      this.uncertainDescendants = true;
      this.forceStop(child);
      throw error;
    }
  }

  private async runCommand(executable: string, args: string[], label: string, signal?: AbortSignal) {
    this.checkAlive();
    signal?.throwIfAborted();
    const spawned = this.activationLease?.beforeSpawn("installer");
    const child = this.installer = spawn(executable, args, { cwd: this.directory, windowsHide: true,
      detached: !windows, env: childEnvironment(process.env, true), stdio: ["ignore", "pipe", "pipe"] });
    const abort = () => this.forceStop(child);
    signal?.addEventListener("abort", abort, { once: true });
    let tail = "";
    let nextProgress = 0;
    const progress = (data: Buffer) => {
      tail = (tail + data).slice(-2000);
      const now = performance.now();
      if (now < nextProgress || signal?.aborted) return;
      nextProgress = now + 150;
      this.publish({ progressMessage: tail.trim().split(/[\r\n]/).at(-1) ?? null });
    };
    child.stdout.on("data", progress);
    child.stderr.on("data", progress);
    try {
      this.recordSpawn(child, spawned);
      const [code, terminationSignal] = await once(child, "close");
      if (terminationSignal) this.uncertainDescendants = true;
      if (!this.uncertainDescendants) spawned?.clear();
      signal?.throwIfAborted();
      if (code !== 0) throw new Error(`${label} failed: ${tail}`);
      this.checkAlive();
    } finally {
      signal?.removeEventListener("abort", abort);
      this.installer = undefined;
    }
  }

  private async installWithPipOrUv(packages: string[], signal?: AbortSignal, resolved?: PythonInstaller, python = this.python) {
    const installer = resolved ?? resolvePythonInstaller(this.installerOptions);
    if (installer?.kind === "uv") {
      this.publish({ packageManager: "uv" });
      await this.runCommand(installer.executable, ["pip", "install", "--python", python, ...packages], "uv pip", signal);
      return "uv" as const;
    }
    this.publish({ packageManager: "pip" });
    if (!defaultProbe(python, ["-m", "pip", "--version"])) {
      this.publish({ progressMessage: "Bootstrapping pip inside virtual environment…" });
      await this.runCommand(python, ["-m", "ensurepip", "--upgrade"], "python -m ensurepip", signal);
    }
    await this.runCommand(
      python,
      ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", ...packages],
      "pip install",
      signal,
    );
    return "pip" as const;
  }

  private async bootstrap(extra: string[], signal?: AbortSignal) {
    fs.mkdirSync(this.directory, { recursive: true });
    const installer = resolvePythonInstaller(this.installerOptions);
    if (!installer) {
      throw new Error("Neither uv nor Python 3.10+ (with venv) was found on PATH. Install uv (recommended, https://docs.astral.sh/uv/) or Python 3.10+ with pip, then retry.");
    }
    this.publish({
      phase: this.state.phase === "ready" ? "ready" : "bootstrapping",
      packageManager: installer.kind,
      error: null,
      progressMessage: installer.kind === "uv" ? "Preparing Python environment with uv…" : "Preparing Python environment with pip…",
    });
    if (!fs.existsSync(this.python)) {
      if (installer.kind === "uv") {
        try { await this.runCommand(installer.executable, ["venv", "--python", "3.13", join(this.directory, this.env.active)], "uv venv", signal); }
        catch { await this.runCommand(installer.executable, ["venv", join(this.directory, this.env.active)], "uv venv", signal); }
      } else {
        await this.runCommand(installer.executable, [...installer.prefixArgs, "-m", "venv", join(this.directory, this.env.active)], "python -m venv", signal);
      }
    }
    // The embedded linter uses marimo's version-specific internal API.
    const packages = DEFAULT_ML_PACKAGES.map(pkg => pkg === "marimo" ? "marimo==0.25.2" : pkg);
    try {
      await this.installWithPipOrUv([...packages, ...extra], signal, installer);
    } finally {
      if (this.state.phase === "ready") this.publish({ progressMessage: null });
    }
    fs.writeFileSync(this.marker, installer.kind);
    this.publish({ venvReady: true, packageManager: installer.kind, progressMessage: null });
  }

  installPackages(packages: string[], signal?: AbortSignal) {
    const names = new Set(normalizePackageList(packages).map(canonicalPackage));
    if (!names.size) throw new Error("Specify at least one Python package");
    return this.enqueue(async () => {
      this.requirePermittedExtras([...names]);
      if (!this.state.venvReady) await this.bootstrap([], signal);
      if (this.state.phase !== "ready") await this.start();
      signal?.throwIfAborted();
      this.requirePermittedExtras([...names]);
      for (const installed of this.state.installedPackages) names.delete(canonicalPackage(installed));
      if (!names.size) return this.state;
      if (this.env.pending) {
        if ([...names].every(n => this.env.packages!.includes(n))) return this.state;
        throw new Error("A package installation is staged. Restart or discard it in settings before staging more.");
      }
      this.publish({ progressMessage: "Staging " + [...names].join(", ") + "…" });
      try { await this.stage([...names], signal); }
      finally { if (this.state.progressMessage !== null) this.publish({ progressMessage: null }); }
      return this.state;
    }, signal);
  }

  // Stage at the permanent path. Moving a venv can break its launch scripts.
  private async stage(names: string[], signal?: AbortSignal) {
    const installer = resolvePythonInstaller(this.installerOptions);
    if (!installer) throw new Error("No usable package manager");
    const name = ".venv-g-" + randomBytes(12).toString("hex");
    const dir = join(this.directory, name), python = envPython(this.directory, name);
    const constraints = join(dir, ".lh-requirements.txt");
    fs.mkdirSync(dir);
    try {
      if (installer.kind === "uv") {
        await this.runCommand(installer.executable, ["venv", "--python", this.python, "--allow-existing", dir], "uv venv", signal);
      } else await this.runCommand(this.python, ["-I", "-m", "venv", dir], "python -m venv", signal);
      const freeze = [
        "from importlib.metadata import distributions",
        "from pathlib import Path",
        "import re,sys",
        "rows=[]",
        "for d in distributions():",
        " n,v=d.metadata['Name'],d.version",
        " if n.lower() in ('pip','wheel','setuptools'): continue",
        " if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*',n) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.!+_-]*',v): raise ValueError('Unsupported package metadata')",
        " rows.append(n+'=='+v)",
        "Path(sys.argv[1]).write_text(chr(10).join(sorted(rows))+chr(10),encoding='utf-8')",
      ].join("\n");
      await this.runCommand(this.python, ["-I", "-c", freeze, constraints], "Pin active dependencies", signal);
      this.requirePermittedExtras(names);
      await this.installWithPipOrUv(["--only-binary=:all:", "-r", constraints, ...names], signal, installer, python);
      if (installer.kind === "uv") await this.runCommand(installer.executable, ["pip", "check", "--python", python], "uv pip check", signal);
      else await this.runCommand(python, ["-I", "-m", "pip", "check"], "pip check", signal);
      await this.runCommand(python, ["-I","-c","import marimo,uvicorn,starlette,numpy,wigglystuff; from marimo._ast.parse import parse_notebook; from marimo._lint.linter import Linter; assert marimo.__version__=='0.25.2'"],"Verify staged runtime",signal);
      signal?.throwIfAborted();
      this.checkAlive();
      this.requirePermittedExtras(names);
      fs.writeFileSync(join(dir, ".lh-marimo-0.25.2-v2"), installer.kind, {flag:"wx"});
      const next = { ...this.env, pending: name, packages: names };
      writeEnvPointer(this.directory,next);
      this.env = next;
    } catch (error) {
      await this.removeGeneration(name);
      throw error;
    }
    this.publish({pendingPackages:names});
  }

  // Only collect explicitly superseded managed generations. Never scan for directories to remove.
  private async removeGeneration(name: string) {
    if (this.uncertainDescendants || !/^\.venv-g-[a-f0-9]{24}$/.test(name) || this.env.active === name || this.env.pending === name || this.runningGeneration === name) return;
    const dir = join(this.directory, name);
    try {
      const st = await fs.promises.lstat(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("Not a managed directory");
      const activePath = join(this.directory, this.env.active);
      // A redirected active environment must never lose its target, even if it looks like old staging.
      if (fs.existsSync(activePath) && fs.lstatSync(activePath).isSymbolicLink()) throw new Error("Redirected active directory");
      await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Marimo left an unused environment on disk:", name);
    }
  }

  private async clearPending() {
    const {active, pending} = this.env;
    if (!pending) return this.state;
    writeEnvPointer(this.directory,{active}); // leave both generations and status intact on failure
    this.env = {active};
    this.publish({pendingPackages:[]});
    await this.removeGeneration(pending); // failure to clean disk must not resurrect the candidate
    return this.state;
  }

  discardStagedPackages() {
    // Filesystem-only maintenance; neither starts Python nor stops live notebooks.
    return this.enqueue(() => this.clearPending(), undefined, true);
  }

  async updateSettings(settings: PluginSettings) {
    this.settings = settings; // synchronous: an uncommitted promotion must see revocations immediately
    if (this.launchedWith) this.publish({});
    if (!this.env.pending || this.packagesPermitted(this.env.packages!)) return;
    await this.enqueue(async () => {
      if (this.env.pending && !this.packagesPermitted(this.env.packages!)) return this.clearPending();
      return this.state;
    }, undefined, true);
  }

  ensureStarted(settings: PluginSettings = this.settings) {
    this.settings = settings;
    if (!this.starting) {
      this.starting = this.enqueue(async () => {
        if (this.server && this.state.phase === "ready") {
          if (performance.now() - this.lastVerified <= 10_000) return this.state;
          const health = await this.healthCheck(this.state.baseUrl!, 1500);
          if (health && this.server) return this.state;
        }
        if (!this.state.venvReady) await this.bootstrap([]);
        return this.start();
      }).finally(() => { this.starting = undefined; });
    }
    return this.starting;
  }

  private async healthCheck(baseUrl: string, timeout: number) {
    try {
      const response = await fetch(`${baseUrl}/lh-api/health`, { signal: AbortSignal.timeout(timeout), redirect: "error" });
      const health = await response.json() as { ok: boolean; packages: string[]; marimoVersion: string };
      if (response.ok && health.ok && response.headers.get("x-lh-instance") === this.instance) {
        this.lastVerified = performance.now();
        return health;
      }
    } catch {
      // A failed probe during startup is expected until uvicorn binds its socket.
    }
  }

  private packagesPermitted(names: readonly string[]) {
    const allowed = new Set([...DEFAULT_ML_PACKAGES, ...this.settings.allowedExtraPackages].map(canonicalPackage));
    return names.every(name => allowed.has(canonicalPackage(name)));
  }

  private requirePermittedExtras(names: readonly string[]) {
    if (!this.packagesPermitted(names)) {
      throw new Error("Staged package no longer approved. The active environment was not replaced.");
    }
  }

  private async start(promotion?: readonly string[], generation = this.env.active) {
    this.checkAlive();
    if (this.server) await this.stop();
    const port = await freePort();
    this.checkAlive();
    if (promotion) this.requirePermittedExtras(promotion);
    const capability = randomBytes(32).toString("hex");
    const baseUrl = `http://127.0.0.1:${port}/r/${capability}`;
    let log = "";
    // Scrub before truncation so a token split across stderr writes cannot
    // survive in the published tail. Consume continuations of redacted paths.
    const credentials = new RegExp(`${capability}|${this.secret}`, "gi");
    const appendLog = (data: string) => {
      log = (log + data).replace(/\/r\/(?:<cap>)?[a-f0-9]+/gi, "/r/<cap>")
        .replace(credentials, "<redacted>").slice(-1800);
    };
    {
      const script = join(this.directory, "_lh_marimo_host.py");
      fs.mkdirSync(join(this.directory, "notebooks"), { recursive: true });
      fs.writeFileSync(script, HOST);
      const launch = {includeCode:this.settings.includeCode, sessionTtlSeconds:this.settings.sessionTtlSeconds};
      this.launchedWith = launch;
      this.publish({ phase: "starting", port, baseUrl: null, progressMessage: "Starting marimo…", error: null });
      const env = childEnvironment(process.env);
      const spawned = this.activationLease?.beforeSpawn("server");
      const child = this.server = spawn(envPython(this.directory, generation), [script, String(port), String(launch.includeCode),
        String(launch.sessionTtlSeconds), join(this.codeDirectory, "math")], { cwd: this.directory, windowsHide: true, detached: !windows,
        stdio: ["pipe", "ignore", "pipe"], env: {
          ...env, LH_MARIMO_SECRET: this.secret, LH_MARIMO_CAPABILITY: capability, PYTHONUTF8: "1", MPLBACKEND: "Agg",
          OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", NUMEXPR_NUM_THREADS: "1",
        } });
      child.stdin.on("error", () => {}); // a stop racing process exit may see EPIPE
      this.runningGeneration = generation;
      child.stderr.setEncoding("utf8").on("data", appendLog);
      child.once("error", error => appendLog(error.message));
      const exited = (code: number | null, signal: NodeJS.Signals | null) => {
        if (this.server !== child) return;
        this.recordHostExit(child, code, signal);
        if (!this.uncertainDescendants) {
          try { spawned?.clear(); }
          catch { this.uncertainDescendants = true; }
        }
        this.server = undefined;
        this.runningGeneration = undefined;
        this.launchedWith = undefined;
        child.stderr.destroy();
        if (this.state.phase !== "idle") this.publish({ phase: "error", port: null, baseUrl: null,
          progressMessage: null, error: log || `Marimo exited (${signal ?? code})` });
      };
      child.once("exit", exited);
      child.once("close", exited);
      this.recordSpawn(child, spawned);
    }
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && this.server && !this.disposed) {
      const health = await this.healthCheck(baseUrl, 1200);
      if (health && this.server && !this.disposed) {
        if (promotion) {
          this.requirePermittedExtras(promotion);
          const installed = new Set(health.packages.map(canonicalPackage));
          if (promotion.some(name => !installed.has(canonicalPackage(name)))) throw new Error("Staged runtime missing a requested package");
        }
        const ready: RuntimeStatus = { ...this.state, phase: "ready", baseUrl, marimoVersion: health.marimoVersion,
          installedPackages: health.packages, progressMessage: null, error: null };
        return promotion ? ready : this.publish(ready); // do not announce a new live endpoint until pointer commit
      }
      await delay(120);
    }
    await this.stop();
    throw new Error(`Marimo failed to start: ${log}`);
  }

  async normalizeCode(code: string, signal?: AbortSignal): Promise<{ code: string; normalized: string[] }> {
    signal?.throwIfAborted();
    if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) throw new Error("Notebook too large");
    const { baseUrl } = await this.ensureStarted();
    this.checkAlive();
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(baseUrl + "/lh-api/normalize", { method: "POST", redirect: "error",
      body: JSON.stringify({ code }), headers: { "Content-Type": "application/json", "X-LH-Secret": this.secret },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    const data = await response.json() as { code?: string; normalized?: string[]; error?: string };
    if (!response.ok || typeof data.code !== "string" || !Array.isArray(data.normalized)) {
      throw new Error(data.error || "Normalization service returned HTTP " + response.status);
    }
    return { code: data.code, normalized: data.normalized };
  }

  async validateCode(code: string, signal?: AbortSignal): Promise<ValidationResult> {
    const start = Date.now();
    try {
      signal?.throwIfAborted();
      const { baseUrl } = await this.ensureStarted();
      this.checkAlive();
      const timeout = AbortSignal.timeout(20_000);
      const response = await fetch(`${baseUrl}/lh-api/validate`, { method: "POST", redirect: "error", body: JSON.stringify({ code }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: { "Content-Type": "application/json", "X-LH-Secret": this.secret } });
      if (!response.ok) throw new Error(`Validation service returned HTTP ${response.status}`);
      return await response.json() as ValidationResult;
    } catch (error) {
      signal?.throwIfAborted();
      return { ok: false, stage: "server", error: String(error), warnings: [], durationMs: Date.now() - start };
    }
  }

  private stopping?: Promise<void>;
  private stop() {
    if (!this.stopping) this.stopping = this.stopOnce().finally(() => { this.stopping = undefined; });
    return this.stopping;
  }

  private async stopOnce() {
    const child = this.server;
    this.publish({ phase: "idle", port: null, baseUrl: null, error: null, progressMessage: null });
    if (!child?.pid) return;
    try {
      const exited = once(child, "exit");
      this.expectedStop = child;
      if (child.stdin?.writable) child.stdin.end("Q");
      if (await Promise.race([exited, delay(5000, null, {ref:false})])) return;
      this.forceStop(child);
      if (!await Promise.race([exited, delay(3000, null, { ref: false })])) {
        throw new Error("Marimo did not exit after forced shutdown");
      }
    } catch (error) {
      this.publish({ phase: "error", error: String(error) });
      throw error;
    }
  }

  restart(settings: PluginSettings) {
    this.settings = settings;
    return this.enqueue(async () => {
      if (this.env.pending) this.requirePermittedExtras(this.env.packages ?? []);
      await this.stop();
      if (!this.env.pending) {
        if (!this.state.venvReady) await this.bootstrap([]);
        return this.start();
      }
      const previous = this.env;
      const next = {active:previous.pending!};
      let ready: RuntimeStatus;
      try {
        ready = await this.start(previous.packages, next.active);
        this.checkAlive();
        this.requirePermittedExtras(previous.packages ?? []);
        writeEnvPointer(this.directory,next);
      } catch (error) {
        if (!this.suspended && !this.disposed) await this.start();
        throw error;
      }
      this.env = next;
      this.publish({...ready,pendingPackages:[]});
      await this.removeGeneration(previous.active);
      return this.state;
    });
  }

  resume() { this.suspended=false; }
  async suspend() {
    this.suspended=true;
    if (this.installer) this.forceStop(this.installer);
    await this.stop();
    await this.queue;
    if (this.server) await this.stop();
  }
  async dispose() {
    this.disposed = true;
    if (this.installer) this.forceStop(this.installer);
    try {
      await this.stop();
      await this.queue;
      this.finalize();
    } catch (error) {
      if (!this.activationLease && !this.server && !this.installer) this.finalize();
      throw error;
    }
  }
}
