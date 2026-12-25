// Runs a submitted notebook once, then looks for sliders that do nothing.
export const VALIDATOR_RUNNER_PY = String.raw`
import runpy, sys
sys.argv = sys.argv[1:]
_ns = runpy.run_path(sys.argv[0], run_name='__main__')
sys.stdout.flush()

# The notebook passed. Move each slider to see whether anything answers it. This is advice only: it
# runs on a fixed budget and can never fail a notebook.
def _probe_sliders(app, notes_path, budget=2.5):
    import json, os, re, threading, time
    from pathlib import Path
    import marimo as mo
    notes_path = Path(notes_path)
    notes_path.write_text('[]', encoding='utf-8')
    stop = threading.Timer(budget, os._exit, (0,))
    stop.daemon = True
    stop.start()
    started = time.perf_counter()
    if any(word in Path(sys.argv[0]).read_text(encoding='utf-8') for word in ('mo.state(', 'open(', 'mo.stop(')):
        return
    _, defs = app.run()
    if time.perf_counter() - started > budget / 5:
        return
    noise = re.compile(r'''(object-id|random-id|id|data-[a-z-]*id)=['"][^'"]*['"]|&quot;uid&quot;:&quot;[^&]*&quot;''')
    def signature(outputs):
        return tuple(noise.sub('', mo.as_html(out).text) for out in outputs if out is not None)
    notes = []
    # A slider can belong to a view that is not selected right now.
    views = any(type(control) in (mo.ui.radio, mo.ui.dropdown, mo.ui.tabs) for control in defs.values())
    cells = list(app._cell_manager.cells())
    for name, control in list(defs.items()):
        if type(control) is not mo.ui.slider:
            continue
        home = next((i for i, cell in enumerate(cells) if cell is not None and name in cell.defs), None)
        if home is None:
            continue
        stops = control.steps or None
        lo, hi = (0, len(stops) - 1) if stops else (control.start, control.stop)
        step = 1 if stops else (control.step or (hi - lo) / 100)
        picks = sorted({min(hi, lo + round((hi - lo) * part / step) * step) for part in (0, .2, .4, .6, .8, 1)})
        if len(picks) < 5:
            continue
        values = [stops[int(i)] for i in picks] if stops else picks
        known = {key: defs[key] for key in cells[home].defs if key in defs}
        original, seen = control._value, []
        try:
            for value in values:
                control._value = value
                # marimo leaves the replaced cell out of the outputs, so the slider itself is not compared.
                seen.append(signature(app.run(defs=known)[0]))
        except Exception as error:
            cause = error.__cause__ or error
            notes.append(f"[slider-error]: '{name}' = {value:g} fails with {type(cause).__name__}: {str(cause)[:160]}. Guard that value or narrow the range.")
        else:
            different = len(set(seen))
            if different <= 2 and not (views and different == 1):
                what = 'nothing changes' if different == 1 else 'the result changes only once'
                notes.append(f"[inert-control]: Moving '{name}' from {values[0]:g} to {values[-1]:g} ({len(values)} positions tried): {what}. Pick a range, scale or model where each part of the slider visibly changes the chart.")
        finally:
            control._value = original
        notes_path.write_text(json.dumps(notes), encoding='utf-8')

try:
    if _ns.get('app') is not None and len(sys.argv) > 1:
        _probe_sliders(_ns['app'], sys.argv[1])
except BaseException:
    pass
`;
