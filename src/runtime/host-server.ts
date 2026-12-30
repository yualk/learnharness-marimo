import { MAX_CODE_BYTES } from "../contract.ts";
import { NORMALIZER_PY } from "../source/normalizer.ts";
import { BRIDGE_HTML_PY } from "./host-bridge.ts";
import { HOST_AUDIT_PY } from "./host-audit.ts";
import { HOST_POLICY_PY, KERNEL_STARTUP_PY } from "./host-policy.ts";
import { OFFLINE_ASSETS_PY, OFFLINE_PY } from "./offline.ts";
import { OWNER_SHUTDOWN_PY, VALIDATOR_CLEANUP_PY } from "./owner-shutdown.ts";
import { VALIDATOR_RUNNER_PY } from "./validator-runner.ts";

export const sensitive = /API_KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|^AWS_|^OPENAI_|^ANTHROPIC_|^GEMINI_|^GH_|^GITHUB_|^AZURE_/i;

export const HOST = String.raw`import ast, asyncio, atexit, hashlib, hmac, json, os, re, signal, subprocess, sys, tempfile, threading, time
import secrets
from contextlib import ExitStack
from importlib.metadata import distributions
from importlib.machinery import PathFinder, SourceFileLoader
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
_LH_DIR = str(Path(__file__).parent)
if _LH_DIR not in sys.path:
    sys.path.insert(0, _LH_DIR)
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

def _lh_patch_widgets():
    try:
        from wigglystuff import TangleLatex as _LHTangleLatex
        _tangle_raw = getattr(_LHTangleLatex, '_esm', '')
        _tangle_esm = _tangle_raw.read_text(encoding='utf-8') if isinstance(_tangle_raw, Path) else str(_tangle_raw)
        _tangle_old = """  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      model.save_changes();
    }, 50);
  }"""
        _tangle_new = """  let lastSave = 0;
  function scheduleSave() {
    if (!saveTimer && performance.now() - lastSave >= 24) {
      lastSave = performance.now();
      model.save_changes();
      return;
    }
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      lastSave = performance.now();
      model.save_changes();
    }, Math.max(8, 28 - (performance.now() - lastSave)));
  }"""
        _tangle_flush = """  function flushSave() {
    clearTimeout(saveTimer);
    saveTimer = null;
    model.save_changes();
  }"""
        # Traitlets applies dragging and values together before notifying _follow_values.
        _tangle_drag = '      model.set("dragging", true);'
        _tangle_saves = (
            (_tangle_old, _tangle_new),
            (_tangle_flush, _tangle_flush.replace('    model.save_changes();', '    lastSave = performance.now();\n    model.save_changes();')),
            (_tangle_drag + '\n      flushSave();', _tangle_drag),
        )
        if all(_tangle_esm.count(_old) == 1 for _old, _new in _tangle_saves):
            for _old, _new in _tangle_saves:
                _tangle_esm = _tangle_esm.replace(_old, _new)
        else:
            sys.stderr.write('[lh-marimo] TangleLatex save patch did not match\n')
        # Show "a - 6b" when b is negative, not "a + -6b". A squared number keeps its own sign.
        _tangle_sign = """          parameterTex(name),
        )"""
        _tangle_signed = _tangle_sign + r"""
        .replace(/([\w)}\]]\s*)([+-])(\s*(?:\\[,;:!]\s*)*(?:\\textcolor\{[^{}]*\}\{\s*)?\\htmlData\{tangle-param=[\w-]+\}\{)-([^{}]*\})(?!\s*\}?\s*\^)/g,
          (_, before, sign, open, rest) => before + (sign === "+" ? "-" : "+") + open + rest)"""
        if _tangle_esm.count(_tangle_sign) == 1:
            _tangle_esm = _tangle_esm.replace(_tangle_sign, _tangle_signed)
        else:
            sys.stderr.write('[lh-marimo] TangleLatex sign patch did not match\n')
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
            ("""  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    if (throttle === 0) {
      syncToModel();
      return;
    }
    if (throttleTimer === null) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        syncToModel();
      }, throttle);
    }
  }""", """  let lastSync = 0;
  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    const gap = throttle === 0 ? 0 : Math.min(Number(throttle) || 28, 28);
    const now = performance.now();
    if (throttleTimer === null && now - lastSync >= gap) {
      lastSync = now;
      syncToModel();
      return;
    }
    if (throttleTimer === null) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        lastSync = performance.now();
        syncToModel();
      }, Math.max(8, gap - (now - lastSync)));
    }
  }"""),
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

        def _lh_lift_dark(color, neutral='#CBD5E1'):
            import colorsys
            from matplotlib import colors as _mc
            try:
                r, g, b, a = _mc.to_rgba(color)
            except Exception:
                return None
            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            if lum >= 0.42:
                return None
            h, l, s = colorsys.rgb_to_hls(r, g, b)
            if s < 0.12 or max(r, g, b) - min(r, g, b) < 0.08:
                nr, ng, nb, _ = _mc.to_rgba(neutral)
                return (nr, ng, nb, a)
            nr, ng, nb = colorsys.hls_to_rgb(h, max(0.66, 1.0 - l * 0.75), min(0.88, max(s, 0.55)))
            return (nr, ng, nb, a)

        def _lh_puck(cls, draw_fn, *args, **kwargs):
            """Draw on the card in its own theme instead of on a white sheet."""
            import marimo as mo
            from matplotlib import colors as _mc
            dark = (mo.query_params().get('theme') or mo.app_meta().theme) == 'dark'
            ink, axis, spine_c, pink = ('#E8EAED', '#B4BAC4', '#3B3F47', '#F472B6') if dark else ('#18181B', '#52525B', '#CBD5E1', '#BE185D')
            kwargs.setdefault('puck_color', pink)

            def draw(ax, puck):
                ax.figure.set_facecolor('none')
                ax.set_facecolor('none')
                ax.tick_params(colors=axis, labelsize=9)
                for side in ('top', 'right'):
                    ax.spines[side].set_visible(False)
                for side in ('bottom', 'left'):
                    ax.spines[side].set_color(spine_c)
                _orig_legend = ax.legend
                def _themed_legend(*largs, **lkwargs):
                    lkwargs.setdefault('frameon', True)
                    lkwargs.setdefault('borderpad', 0.35)
                    lkwargs.setdefault('labelspacing', 0.28)
                    lkwargs.setdefault('handlelength', 1.35)
                    lkwargs.setdefault('handletextpad', 0.45)
                    lkwargs.setdefault('borderaxespad', 0.35)
                    lkwargs.setdefault('markerscale', 0.68)
                    if 'fontsize' in lkwargs and isinstance(lkwargs['fontsize'], (int, float)):
                        lkwargs['fontsize'] = min(lkwargs['fontsize'], 7.5)
                    else:
                        lkwargs.setdefault('fontsize', 7.5)
                    if dark:
                        lkwargs.setdefault('facecolor', (0.11, 0.12, 0.15, 0.84))
                        lkwargs.setdefault('edgecolor', '#3F444D')
                        lkwargs.setdefault('labelcolor', ink)
                    else:
                        lkwargs.setdefault('facecolor', (0.99, 0.99, 0.98, 0.88))
                        lkwargs.setdefault('edgecolor', '#D8DADD')
                        lkwargs.setdefault('labelcolor', ink)
                    leg = _orig_legend(*largs, **lkwargs)
                    if leg is not None:
                        frame = leg.get_frame()
                        frame.set_linewidth(0.75)
                        if hasattr(frame, 'set_boxstyle'):
                            frame.set_boxstyle('round,pad=0.28,rounding_size=0.18')
                    return leg
                ax.legend = _themed_legend
                try:
                    draw_fn(ax, puck)
                finally:
                    ax.legend = _orig_legend
                for text in (ax.title, ax.xaxis.label, ax.yaxis.label):
                    if text.get_color() in ('black', 'k') or (dark and _lh_lift_dark(text.get_color(), ink) is not None):
                        text.set_color(ink)
                if dark:
                    # Remap hardcoded light-mode backdrop fills (e.g. #f1f5f9, white) to a sleek dark surface.
                    for patch in ax.patches:
                        try:
                            fc = _mc.to_rgba(patch.get_facecolor())
                        except Exception:
                            continue
                        lum = 0.2126 * fc[0] + 0.7152 * fc[1] + 0.0722 * fc[2]
                        chroma = max(fc[:3]) - min(fc[:3])
                        if fc[3] >= 0.35 and lum > 0.72 and chroma < 0.14:
                            patch.set_facecolor((0.14, 0.17, 0.22, 0.72))
                            try:
                                ec = _mc.to_rgba(patch.get_edgecolor())
                                if ec[3] > 0 and (0.2126 * ec[0] + 0.7152 * ec[1] + 0.0722 * ec[2]) < 0.35:
                                    patch.set_edgecolor((0.39, 0.45, 0.55, 0.75))
                            except Exception:
                                pass
                    # Lift unreadable dark hardcoded annotations/labels while preserving their hue.
                    for text in ax.texts:
                        lifted = _lh_lift_dark(text.get_color(), '#CBD5E1')
                        if lifted is not None:
                            text.set_color(lifted)
                    # Ensure any legend created via direct figure/axes API also matches dark theme.
                    leg = ax.get_legend()
                    if leg is not None:
                        frame = leg.get_frame()
                        fc = _mc.to_rgba(frame.get_facecolor())
                        if (0.2126 * fc[0] + 0.7152 * fc[1] + 0.0722 * fc[2]) > 0.5:
                            frame.set_facecolor((0.11, 0.12, 0.15, 0.84))
                            frame.set_edgecolor('#3F444D')
                            frame.set_linewidth(0.75)
                        for t in (*leg.get_texts(), leg.get_title()):
                            lifted = _lh_lift_dark(t.get_color(), ink)
                            if lifted is not None:
                                t.set_color(lifted)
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
            ("""  // Throttle state for save_changes
  let throttleTimer = null;

  function syncToModel() {
    model.save_changes();
  }

  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    if (throttle === 0) {
      syncToModel();
    } else {
      if (throttleTimer === null) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          syncToModel();
        }, throttle);
      }
    }
  }""", """  // Leading + closed-loop sync: instant frame-0 response and 60fps canvas puck tracking.
  let throttleTimer = null, syncBusy = false, syncDirty = false, lastSync = 0, drawFrame = 0;

  function scheduleDraw() {
    if (!drawFrame) drawFrame = requestAnimationFrame(() => { drawFrame = 0; draw(); });
  }

  function syncToModel() {
    if (throttleTimer !== null) { clearTimeout(throttleTimer); throttleTimer = null; }
    syncDirty = false;
    syncBusy = true;
    lastSync = performance.now();
    model.save_changes();
  }

  function throttledSync() {
    const throttle = model.get("throttle");
    if (throttle === "dragend") return;
    const gap = throttle === 0 ? 0 : Math.min(Number(throttle) || 28, 28);
    const now = performance.now();
    if (!syncBusy && now - lastSync >= gap) {
      syncToModel();
      return;
    }
    syncDirty = true;
    if (throttleTimer === null) {
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        if (syncDirty) syncToModel();
      }, Math.max(12, gap - (now - lastSync)));
    }
  }"""),
            ('    throttledSync();\n    draw();', '    throttledSync();\n    scheduleDraw();'),
            ('  canvas.addEventListener("mousemove", handleMove);', '  document.addEventListener("mousemove", handleMove);'),
            ('  canvas.addEventListener("touchmove", handleMove);', '  document.addEventListener("touchmove", handleMove, { passive: false });'),
            ("""  model.on("change:chart_base64", function () {
    chartImage.src = model.get("chart_base64");
  });""", """  model.on("change:chart_base64", function () {
    syncBusy = false;
    chartImage.src = model.get("chart_base64");
    if (syncDirty && isDragging) throttledSync();
  });"""),
        )
        _pk_touch = re.compile(r'coords = \{\s*x: event\.touches\[0\]\.clientX[^}]*\};')
        if all(_pk_esm.count(old) == 1 for old, _ in _pk_edits) and len(_pk_touch.findall(_pk_esm)) == 2:
            for _pk_old, _pk_new in _pk_edits:
                _pk_esm = _pk_esm.replace(_pk_old, _pk_new)
            _LHChartPuck._esm = _pk_touch.sub('coords = getCanvasCoords(event.touches[0]);', _pk_esm)

            def _sharp_png(fig):
                import base64, io
                buf = io.BytesIO()
                fig.savefig(buf, format='png', dpi=fig.dpi * 1.5, pil_kwargs={'compress_level': 1})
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
    const wait = 28 - (now - lastSave);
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

    try:
        from wigglystuff import TangleSlider as _LHTangleSlider
        _ts_raw = getattr(_LHTangleSlider, '_esm', '')
        _ts_esm = _ts_raw.read_text(encoding='utf-8') if isinstance(_ts_raw, Path) else str(_ts_raw)
        _ts_old = """    let updateTimeout;
    function debouncedUpdateModel() {
        clearTimeout(updateTimeout);
        updateTimeout = setTimeout(updateModel, 50); // Debounce for 100ms
    }"""
        _ts_new = """    let updateTimeout = null, lastUpdate = 0;
    function debouncedUpdateModel() {
        const now = performance.now();
        if (!updateTimeout && now - lastUpdate >= 24) {
            lastUpdate = now;
            updateModel();
            return;
        }
        if (updateTimeout) return;
        updateTimeout = setTimeout(() => {
            updateTimeout = null;
            lastUpdate = performance.now();
            updateModel();
        }, Math.max(8, 28 - (now - lastUpdate)));
    }"""
        if _ts_esm.count(_ts_old) == 1:
            _LHTangleSlider._esm = _ts_esm.replace(_ts_old, _ts_new, 1)
    except Exception:
        pass

_asset_tag = f"{marimo.__version__}-{secrets.token_hex(6)}"
asset_root = f'/lh-assets/marimo-{_asset_tag}'
MATH_ROOT = f'/lh-assets/math-{_asset_tag}'
${OFFLINE_ASSETS_PY}

# _localized_scripts asks to localize widgets too. Defer both sets of patches
# until package initialization completes, before the first importing cell resumes.
_patch_widget_assets = _localize_widgets

def _localize_widgets(math_root):
    lock = threading.Lock()

    class WidgetLoader(SourceFileLoader):
        def exec_module(self, module):
            super().exec_module(module)
            with lock:
                if finder in sys.meta_path:
                    sys.meta_path.remove(finder)
                    patch()

    class WidgetFinder:
        def find_spec(self, fullname, path=None, target=None):
            # Importing a submodule always initializes its parent first.
            if fullname != 'wigglystuff':
                return None
            spec = PathFinder.find_spec(fullname, path)
            if spec and isinstance(spec.loader, SourceFileLoader):
                spec.loader = WidgetLoader(fullname, spec.origin)
            return spec

    def patch():
        _lh_patch_widgets()
        try:
            _patch_widget_assets(math_root)
        except Exception as err:
            sys.stderr.write(f'[lh-marimo] offline widget assets unavailable: {err}\n')

    if 'wigglystuff' in sys.modules:
        patch()
    else:
        finder = WidgetFinder()
        sys.meta_path.insert(0, finder)

static_dir = Path(marimo.__file__).parent / '_static'

${BRIDGE_HTML_PY}

def installed_packages():
    return sorted({name.lower() for d in distributions() if (name := d.name)})

packages = None

def health(request):
    global packages
    if packages is None or request.query_params.get('refresh') == '1':
        packages = installed_packages()
    state = dict(ok=True, marimoVersion=marimo.__version__, packages=packages, pid=os.getpid())
    if hmac.compare_digest(request.headers.get('x-lh-secret', '').encode(), SECRET.encode()):
        worker = VALIDATOR.standby
        proc = VALIDATOR.active.get(worker)
        state.update(validatorCount=len(VALIDATOR.active),
            standbyPid=proc.pid if proc and worker.log.tail.ready else None)
    return JSONResponse(state,
        headers={'X-LH-Instance': hashlib.sha256(SECRET.encode()).hexdigest()})

# Install the same guard before the notebook, while keeping its __main__ semantics.
VALIDATOR_RUNNER = ${JSON.stringify(OFFLINE_PY)} + r'''
import os as _lh_os, sys
_lh_hdir = _lh_os.environ.pop('LH_HELPERS_DIR', '')
if _lh_hdir and _lh_hdir not in sys.path:
    sys.path.insert(0, _lh_hdir)

def _warm_framework():
    import marimo
    from marimo._lint import run_check
    from marimo._ast.load import load_app
    app = marimo.App()

    @app.cell
    def _():
        import marimo as mo
        import numpy
        import plotly.graph_objects as go
        mo.ui.slider(0, 1, value=0)
        mo.ui.plotly(go.Figure(go.Scatter(x=[0], y=[0])))
        return

    app.run()

def _accept_once():
    import json, os, threading, time
    deadline = float(sys.argv[1])
    stop = threading.Timer(max(0, deadline - time.monotonic()), os._exit, (0,))
    stop.daemon = True
    stop.start()
    # Prime the lazy script runner and serializers in the standby's own cwd.
    try:
        _warm_framework()
    except Exception as err:
        print(f'[lh-marimo] validator warmup skipped: {err}', file=sys.stderr)
    print('READY', flush=True)
    # No pending synchronous read during Windows DLL initialization. The final
    # newline commits the job; an incomplete write can never run user code.
    if os.name == 'nt':
        import _winapi, msvcrt
        handle = msvcrt.get_osfhandle(0)
        ready_at = time.monotonic()
        while not _winapi.PeekNamedPipe(handle, 0)[0]:
            elapsed = time.monotonic() - ready_at
            time.sleep(.002 if elapsed < .5 else .008 if elapsed < 2.5 else .020)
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
del _accept_once, _warm_framework
''' + ${JSON.stringify(VALIDATOR_RUNNER_PY)}

def spawn_validator(directory, log, args, standby):
    env = {k:v for k,v in os.environ.items() if not SENSITIVE.search(k)}
    env.update(MPLBACKEND='Agg', PYTHONIOENCODING='utf-8', OMP_NUM_THREADS='1',
        OPENBLAS_NUM_THREADS='1', MKL_NUM_THREADS='1', NUMEXPR_NUM_THREADS='1',
        VECLIB_MAXIMUM_THREADS='1', BLIS_NUM_THREADS='1', LH_HELPERS_DIR=_LH_DIR)
    runner = directory / '_lh_offline_runner.py'
    runner.write_text(VALIDATOR_RUNNER, encoding='utf-8')
    with _offline_allow_process():
        return subprocess.Popen([sys.executable, '-I', '-X', 'utf8', str(runner), *args], cwd=directory, env=env,
            stdin=subprocess.PIPE if standby else subprocess.DEVNULL, bufsize=0,
            stdout=log, stderr=log, start_new_session=os.name != 'nt')

${VALIDATOR_CLEANUP_PY}

# Installed before Popen, so _LogTail's drain thread signals even a split READY line.
class _StandbyTail(bytearray):
    ready = False

    def __init__(self, event):
        super().__init__()
        self.event = event

    def extend(self, chunk):
        super().extend(chunk)
        if not self.ready and self.endswith((b'READY\n', b'READY\r\n')):
            self.ready = True
            self.event.set()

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
                    worker.ready_event = threading.Event()
                    worker.log.tail = _StandbyTail(worker.ready_event)
                    directory = Path(worker.enter_context(tempfile.TemporaryDirectory()))
                    worker.started = time.monotonic()
                    worker.deadline = worker.started + 45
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
            worker.ready_event.set()
        worker.close()
        del self.active[worker]

    def _prepare(self):
        with self.lock:
            if self.closed or self.standby or len(self.active) >= 2:
                return
            worker = self.standby = self._spawn()
            proc = self.active[worker]
        proc.wait()
        worker.ready_event.set()
        with self.lock:
            if self.standby is worker:
                self._close(worker)

    def start(self, stack, path, notes, receipt, token, lease):
        with self.lock:
            candidate = self.standby
            if candidate and (candidate.ready_event.is_set() or self.active[candidate].poll() is not None):
                candidate = None
        if candidate:
            # A full framework warmup can exceed a second. Avoid paying for
            # both a partial wait and another cold Python on consecutive jobs.
            until = min(candidate.started + 2.5, candidate.deadline - .1)
            while not lease.cancelled:
                remaining = until - time.monotonic()
                if remaining <= 0 or candidate.ready_event.wait(min(.08, remaining)):
                    break
        with self.lock:
            if lease.cancelled:
                raise RuntimeError('Validation cancelled')
            if self.closed:
                raise RuntimeError('Validator is shutting down')
            worker = self.standby
            if worker:
                proc = self.active[worker]
                alive = proc.poll() is None and time.monotonic() < worker.deadline - .1
                if alive and worker.log.tail.ready:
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
            # Pre-spawn the next standby IN PARALLEL while this validation executes so
            # back-to-back validations hit a warm standby instead of sawtoothing cold.
            if not self.closed and not self.standby and len(self.active) < 2:
                threading.Thread(target=self._prepare, daemon=True).start()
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
        proc, log = VALIDATOR.start(stack, path, notes, receipt, token, lease)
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

${HOST_AUDIT_PY}

def _lh_split_bridge(bridge_html, asset_root):
    def asset(text, suffix):
        data = text.encode('utf-8')
        name = 'lh-bridge-' + hashlib.sha256(data).hexdigest()[:8] + suffix
        (asset_root / name).write_bytes(data)
        return name

    css, widgets, script = bridge_html.split('</style>', 2)
    css = css.removeprefix('<style>')
    widget_css = widgets.removeprefix('<style id="lh-widget-styles">')
    bootstrap, start, tail = script.partition('window.__lhExtStart=1;')
    extension = ''
    if start:
        extension, end, after = tail.partition('window.__lhExtEnd=1;')
        if not end:
            raise ValueError('Missing bridge enhancement end marker')
        bootstrap += after

    stylesheet = asset(css, '.css')
    bundle = asset('window.__lhWidgetCss=' + json.dumps(widget_css) + ';\n' + extension, '.js')
    html = (f'<link rel="stylesheet" href="/lh-assets/{stylesheet}">' + bootstrap +
            f'<script defer src="/lh-assets/{bundle}"></script>')
    return html, stylesheet, bundle

local_assets = Path(__file__).parent / '_lh_marimo_assets'
localized_scripts = _localized_scripts(static_dir, local_assets, math_root=MATH_ROOT)
BRIDGE_HTML, bridge_css, bridge_js = _lh_split_bridge(BRIDGE_HTML, local_assets)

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

# Expose only the two current content hashes, never the local directory.
def bridge_routes(immutable):
    static = SharedStatic(local_assets, immutable=immutable)
    def route(name, mime):
        async def serve(request):
            response = await static.get_response(name, request.scope)
            if response.status_code == 200:
                response.headers['Content-Type'] = mime + '; charset=utf-8'
            return response
        return Route('/lh-assets/' + name, serve)
    return [route(bridge_css, 'text/css'), route(bridge_js, 'application/javascript')]

static_assets = SharedStatic(static_dir, immutable=True)
math_assets = SharedStatic(sys.argv[4], immutable=True, check_dir=False)
notebooks_dir = str(Path(__file__).parent / 'notebooks')
# Select the Windows add_reader-compatible policy before uvicorn creates its
# loop. The rest of marimo's server imports aren't needed for validation.
from marimo._utils.asyncio_utils import initialize_asyncio
initialize_asyncio()
_notebooks = None

async def notebooks(scope, receive, send):
    global _notebooks
    # No await during construction: all requests share one directory/session cache.
    if _notebooks is None:
        _notebooks = marimo.create_asgi_app(quiet=True, include_code=sys.argv[2]=='true', session_ttl=int(sys.argv[3]),
            show_tracebacks=True, html_head=BRIDGE_HTML, asset_url=asset_root).with_dynamic_directory(path='/nb', directory=notebooks_dir).build()
    await _notebooks(scope, receive, send)

private = Starlette(routes=[
    *bridge_routes(False),
    Route('/lh-api/health', health),
    Route('/lh-api/validate', source_request, methods=['POST']),
    Route('/lh-api/normalize', source_request, methods=['POST']),
    Mount(asset_root, app=SharedStatic(static_dir, immutable=False)),
    Mount(MATH_ROOT, app=SharedStatic(sys.argv[4], immutable=False, check_dir=False)),
    Mount('/', app=notebooks),
])
# No bare-origin fallback: browser capability guards every notebook HTTP/WS endpoint.
app = Starlette(routes=[
    *bridge_routes(True),
    Mount(CAP_PATH, app=private), Mount(asset_root, app=static_assets), Mount(MATH_ROOT, app=math_assets),
])
app.add_middleware(TrustedHostMiddleware, allowed_hosts=['127.0.0.1'])
asgi_app = LocalPerimeter(app, origin='http://127.0.0.1:'+sys.argv[1])
${OWNER_SHUTDOWN_PY}
if __name__ == '__main__':
    config = uvicorn.Config(asgi_app, host='127.0.0.1', port=int(sys.argv[1]), log_level='warning', access_log=False, timeout_graceful_shutdown=2)
    class HostServer(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            if self.started:
                print('READY', flush=True)
    serve_owned(HostServer(config), VALIDATOR, sys.stdin.buffer)
`;
