// Runs a submitted notebook once, then moves its sliders and reports what does not answer.
export const VALIDATOR_RUNNER_PY = String.raw`
import os, runpy, sys
from pathlib import Path

sys.argv = sys.argv[1:]
_receipt = os.environ.pop('LH_VALIDATOR_RECEIPT', None)
_token = os.environ.pop('LH_VALIDATOR_TOKEN', None)
if len(sys.argv) >= 4:
    _receipt, _token = sys.argv[2:4]
    del sys.argv[2:4]
_path = sys.argv[0]
_notes = sys.argv[1] if len(sys.argv) > 1 else None

import marimo as mo

def _execute():
    # Run the submitted source unchanged, including its own __main__ guard.
    original = mo.App.run
    captured = None
    def capture(self, *args, **kwargs):
        nonlocal captured
        result = original(self, *args, **kwargs)
        if captured is None and getattr(sys.modules['__main__'], 'app', None) is self:
            captured = self, result[1]
        return result
    mo.App.run = capture
    try:
        app = runpy.run_path(_path, run_name='__main__').get('app')
    finally:
        mo.App.run = original
    if captured is not None and captured[0] is app:
        return captured
    return app, app.run()[1] if app is not None else {}

_app, _defs = _execute()
sys.stdout.flush()
if _receipt and _token:
    Path(_receipt).write_text(_token, encoding='utf-8')

# Advice only: a slow or failed probe cannot invalidate a successful notebook.
def _probe_sliders(app, defs, notes_path, budget=2.5):
    import json
    def report(notes, tested):
        notes_path.write_text(json.dumps(dict(notes=notes, tested=tested)), encoding='utf-8')
    report([], 0)
    sliders = []
    for name, control in defs.items():
        if type(control) is not mo.ui.slider:
            continue
        stops = control.steps or None
        lo, hi = (0, len(stops) - 1) if stops else (control.start, control.stop)
        step = 1 if stops else (control.step or (hi - lo) / 100)
        picks = sorted({min(hi, lo + round((hi - lo) * part / step) * step) for part in (0, 1/3, 2/3, 1)})
        if len(picks) >= 4:
            sliders.append((name, control, picks))
    if not sliders:
        return
    source = Path(_path).read_text(encoding='utf-8')
    if any(word in source for word in ('mo.state(', 'open(', 'mo.stop(')):
        return
    import threading
    stop = threading.Timer(budget, os._exit, (0,))
    stop.daemon = True
    stop.start()
    import base64, hashlib, html, math, re
    np = sys.modules.get('numpy')
    noise = re.compile(r'''(object-id|random-id|id|data-[a-z-]*id)=['"][^'"]*['"]|&quot;uid&quot;:&quot;[^&]*&quot;''')
    figure = re.compile(r"data-figure='([^']*)'")
    def extent(fig, axis):
        nonlocal np
        low, high = math.inf, -math.inf
        for trace in fig.get('data', ()):
            data = trace.get(axis)
            if data is None:
                continue
            if isinstance(data, dict):
                if np is None:
                    import numpy as np
                data = np.frombuffer(base64.b64decode(data['bdata']), dtype=data['dtype'])
            if np is not None and isinstance(data, (list, np.ndarray)) and len(data) > 32:
                try:
                    values = np.asarray(data)
                except (TypeError, ValueError, OverflowError):
                    values = None
                if values is not None and values.ndim == 1 and values.dtype.kind in 'iuf':
                    if values.dtype.kind == 'f':
                        finite = np.isfinite(values)
                        if not finite.all():
                            values = values[finite]
                    if values.size:
                        low = min(low, values.min().item())
                        high = max(high, values.max().item())
                    continue
            for value in data:
                if (isinstance(value, (int, float)) or (np is not None and isinstance(value, np.number))) and math.isfinite(value):
                    low, high = min(low, value), max(high, value)
        return low, high
    def axes(fig):
        layout = fig.get('layout', {})
        title = (layout.get('title') or {}).get('text') or 'untitled'
        spans = {}
        if all(t.get('type', 'scatter') in ('scatter', 'scattergl', 'bar') for t in fig.get('data', ())):
            for axis in 'xy':
                if (layout.get(axis + 'axis') or {}).get('range') is None:
                    spans[axis] = extent(fig, axis)
        return title[:40], spans
    def summarize(outputs):
        digest = hashlib.blake2b(digest_size=16)
        figures = []
        for out in outputs:
            if out is None:
                continue
            text = mo.as_html(out).text
            clean = noise.sub('', text).encode()
            digest.update(len(clean).to_bytes(8, 'little'))
            digest.update(clean)
            if "data-figure='" not in text:
                continue
            for match in figure.finditer(text):
                figures.append(axes(json.loads(html.unescape(match[1]))))
        return digest.digest(), figures
    def loose_axes(runs):
        loose = {}
        for figs in zip(*runs):
            for axis in 'xy':
                if not all(axis in spans for _, spans in figs):
                    continue
                spans = [spans[axis] for _, spans in figs]
                size = max((b - a for a, b in spans if b >= a), default=0)
                if size and max(abs(a - c) + abs(b - d) for a, b in spans for c, d in spans if b >= a and d >= c) > size * .1:
                    loose[f"{axis} ('{figs[0][0]}')"] = None
        return loose
    notes, tested, moving = [], 0, {}
    # A slider can belong to a view that is not selected right now.
    views = any(type(control) in (mo.ui.radio, mo.ui.dropdown, mo.ui.tabs) for control in defs.values())
    cells = [cell for cell in app._cell_manager.cells() if cell is not None]
    setup_defs = set(app._setup._glbls) if getattr(app, '_setup', None) is not None else set()
    homes, consumers, reusable = {}, {}, {}
    for index, cell in enumerate(cells):
        for key in cell.defs:
            homes[key] = index
        for key in cell.refs:
            consumers.setdefault(key, []).append(index)
        if cell.defs and not (cell.defs & setup_defs) and all(key in defs for key in cell.defs):
            reusable.update((key, defs[key]) for key in cell.defs)
    for name, control, picks in sliders:
        home = homes.get(name)
        if home is None:
            continue
        # A move changes only this name, not other controls defined alongside it.
        known = reusable.copy()
        known.update((key, defs[key]) for key in cells[home].defs if key in defs)
        visited = {home}
        pending = [name]
        while pending:
            for index in consumers.get(pending.pop(), ()):
                if index in visited:
                    continue
                visited.add(index)
                for key in cells[index].defs:
                    known.pop(key, None)
                    pending.append(key)
        # Convert like a real move does, so an integer slider stays an integer.
        values = [control._convert_value(pick) for pick in picks]
        original, seen, runs = control._value, set(), []
        try:
            for value in values:
                control._value = value
                # marimo leaves the replaced cell out of the outputs, so the slider itself is not compared.
                signature, figures = summarize(app.run(defs=known)[0])
                seen.add(signature)
                runs.append(figures)
        except Exception as error:
            cause = error.__cause__ or error
            notes.append(f"[slider-error]: '{name}' = {value:g} fails with {type(cause).__name__}: {str(cause)[:160]}. Guard that value or narrow the range.")
        else:
            different = len(seen)
            if different <= 2 and not (views and different == 1):
                what = 'nothing changes' if different == 1 else 'the result changes only once'
                notes.append(f"[inert-control]: Moving '{name}' from {values[0]:g} to {values[-1]:g} ({len(values)} positions tried): {what}. Pick a range, scale or model where each part of the slider visibly changes the chart.")
            else:
                tested += 1
                for axis in loose_axes(runs):
                    moving.setdefault(axis, []).append(name)
        finally:
            control._value = original
        report(notes + [f"[free-axes]: The {axis} axis rescales as {', '.join(names)} moves, which hides the change. Give it a fixed range that fits every position." for axis, names in moving.items()], tested)

try:
    if _notes:
        _probe_sliders(_app, _defs, Path(_notes))
except BaseException:
    pass
sys.stdout.flush()
sys.stderr.flush()
os._exit(0)
`;
