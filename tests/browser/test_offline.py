"""Render the tutor widget catalog with a preinstalled disposable runtime and cold Chromium contexts."""
import argparse
import os
import sys
import tempfile
from pathlib import Path
from textwrap import dedent, indent
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from harness import HERE, TIMEOUT, backend, external_guard, frame_of, mount, redact, shell_server


def lesson(body):
    return ("@app.cell\ndef _():\n    import marimo as mo\n    return (mo,)\n\n"
            "@app.cell\ndef _(mo):\n" + indent(dedent(body).strip(), "    ") + "\n    return\n")


MATH = r'''@app.cell
def _():
    import marimo as mo
    from wigglystuff import FormulaAnimation, TangleLatex
    return FormulaAnimation, TangleLatex, mo

@app.cell
def _(FormulaAnimation, TangleLatex, mo):
    coefficient = mo.ui.anywidget(TangleLatex(latex=r"f(x)=\tangle{a}x^2",
        parameters={"a": {"value": 1.5, "min_value": 0, "max_value": 4, "step": 0.05, "digits": 2}}))
    solution = mo.ui.anywidget(FormulaAnimation(title="Solve for x", steps=[
        {"tex": "2x+4=10", "note": "Start"}, {"tex": "2x=6", "note": "Subtract four"},
        {"tex": "x=3", "note": "Divide by two"}], spotlight=False, height=240))
    _long = mo.md(r"$$\text{cost per cell travelled}=1+\lambda / \text{clearance} + \text{turning penalty}$$")
    mo.vstack([coefficient, solution, mo.hstack([_long, mo.md("Beside it")], widths="equal")])
    return coefficient, solution

@app.cell
def _(coefficient, mo, solution):
    import plotly.graph_objects as go
    _a = coefficient.committed_values["a"]
    _fig = go.Figure(go.Scatter(x=[0, 1, 2], y=[0, _a, 4*_a], mode="lines+markers", **lh_line("Quadratic")))
    _fig.update_layout(title_text="$E=mc^2$")
    _fig.update_xaxes(range=[-0.25, 2.25])
    _fig.update_yaxes(range=[-1, 17])
    mo.vstack([mo.md(f"Solution index: {solution.step}"), lh_plotly(_fig, selectable=True)])
    return
'''

DRAW = lesson('''
    import numpy as np
    from wigglystuff import BezierCurve, ChartPuck, EdgeDraw, GridDraw, HeatmapSelect, ScatterWidget, SplineDraw
    _points = [{"x": 30, "y": 40, "color": "#1f77b4"}, {"x": 120, "y": 100, "color": "#1f77b4"}]
    _spline = SplineDraw(spline_fn=lambda x, y: (x, y), width=260, height=180)
    _spline.data = _points
    _widgets = [
        ChartPuck.from_callback(lambda ax, puck: ax.axvline(puck.x[0]), (-3, 3), (-2, 2), x=0., y=0., figsize=(3, 2)),
        GridDraw(rows=4, cols=4, width=220, height=220, dots=[[1, 2]]),
        EdgeDraw(names=["A", "B", "C"], directed=True, links=[("A", "B")], width=300, height=220),
        ScatterWidget(data=_points, width=260, height=180), _spline,
        BezierCurve(points=[{"x": 0.1, "y": 0.2}, {"x": 0.5, "y": 0.9}, {"x": 0.9, "y": 0.3}],
                    x_bounds=(0, 1), y_bounds=(0, 1), show_axes=True, width=260, height=200),
        HeatmapSelect(np.arange(64).reshape(8, 8), x_range=(0, 1), y_range=(0, 1), cell_width=16, cell_height=16),
    ]
    mo.vstack([mo.ui.anywidget(_widget) for _widget in _widgets])
''')

CONTROLS = lesson('''
    from wigglystuff import (CircularSlider, CircularRangeSlider, PlaySlider, SortableList, TangleChoice,
                             TangleSlider, TangleDistribution, ThreeWidget, ParallelCoordinates)
    _rows = [{"length": 1, "mass": 2, "label": "A"}, {"length": 3, "mass": 1, "label": "B"},
             {"length": 2, "mass": 4, "label": "C"}]
    _widgets = [
        TangleChoice(["Call", "Put"]), TangleSlider(amount=0.5, min_value=0., max_value=1., step=0.01, digits=2),
        TangleDistribution("beta", params={"a": 2., "b": 2.}, template="Prior mean {mean:.2f}"),
        CircularSlider(start=0, stop=360, step=5, value=45, size=140),
        CircularRangeSlider(start=0, stop=360, step=5, value=(30, 150)),
        PlaySlider(value=2, min_value=0, max_value=5, step=1, loop=False),
        SortableList(["Linear", "Constant", "Quadratic"]),
        ThreeWidget(data=[{"x": 1., "y": 2., "z": 3., "size": 0.2, "color": "#38bdf8"}],
                    width=300, height=300, show_grid=True, show_axes=True, axis_labels=["X", "Y", "Z"]),
        ParallelCoordinates(data=_rows, color_by="label", height=360),
    ]
    mo.vstack([mo.ui.anywidget(_widget) for _widget in _widgets])
''')

CHARTS = lesson(r'''
    import altair as alt
    import pandas as pd
    _df = pd.DataFrame({"x": [0, 1, 2], "score": [1, 3, 2], "label": ["North", "South", "East"]})
    _chart = alt.Chart(_df).mark_point(filled=True).encode(x="x:Q", y="score:Q").properties(width="container", height=200)
    _fig, _ax = lh_mpl(figsize=(3, 2))
    _ax.plot([0, 1], [1, 2])
    mo.vstack([
        mo.ui.altair_chart(lh_altair(_chart), chart_selection="interval", legend_selection=False),
        lh_table(_df), mo.ui.data_editor(_df, editable_columns=["score"]),
        mo.mermaid("flowchart LR\n A[Input] --> B[Output]"), _fig,
    ])
''')

MEDIA = lesson('''
    import numpy as np
    _before = np.zeros((120, 240, 3), dtype=np.uint8)
    _after = _before + 200
    mo.vstack([lh_compare(_before, _after), mo.image_compare(_before, _after, value=50, width=240),
               mo.audio(src=np.zeros(16000), rate=8000, normalize=False)])
''')

NATIVE = lesson(r'''
    get_count, set_count = mo.state(0)
    _prediction = mo.ui.radio(["Increases", "Decreases"], label="Predict").form(submit_button_label="Commit prediction")
    mo.vstack([
        mo.md(r"$$E=\frac{1}{2}mv^2$$"),
        mo.ui.slider(1, 4, value=1, step=1, label="Speed", show_value=True),
        mo.ui.range_slider(start=0, stop=10, value=[2, 7], step=0.5), mo.ui.number(start=1, stop=100, value=10),
        mo.ui.matrix([[1., 0.], [0., 1.]], min_value=-3, max_value=3, step=0.05, precision=2),
        mo.ui.button(label="Advance count", on_click=lambda _: set_count(lambda n: n+1)),
        _prediction, mo.ui.checkbox(label="Skip prediction"), mo.ui.run_button(label="Run fit"),
        mo.stat(value="12 V", label="Peak", caption="Measured voltage"), mo.callout(mo.md("Limit reached"), kind="warn"),
        lh_metrics(("Rise", "2.30", "s"), ("Height", "4.80", "m")),
        mo.accordion({"Inspect notes": mo.md("Raw observations")}),
        mo.tabs({"Summary": mo.md("Ready"), "Fit": mo.lazy(lambda: mo.md("Computed fit"))}),
    ])
''')

NATIVE += '''
@app.cell
def _(mo):
    vote = mo.ui.radio(["Yes", "No"], label="Vote").form(submit_button_label="Commit vote")
    vote
    return (vote,)

@app.cell
def _(mo, vote):
    mo.md(f"Recorded vote: {vote.value}")
    return
'''


NARROW = '''@app.cell
def _():
    import marimo as mo
    import numpy as np
    import plotly.graph_objects as go
    from wigglystuff import HeatmapSelect
    return HeatmapSelect, go, mo, np

@app.cell
def _(HeatmapSelect, mo, np):
    field = mo.ui.anywidget(HeatmapSelect(np.arange(400).reshape(20, 20), x_range=(0, 19), y_range=(0, 19), cell_width=24, cell_height=12))
    lh_pane(field, "left")
    return (field,)

@app.cell
def _(field, go, mo):
    _fig = go.Figure([go.Scatter(x=[0, 1], y=[0, 1], name="Observed intensity"), go.Scatter(x=[0, 1], y=[1, 0], name="Diffraction envelope")])
    _fig.update_layout(title="Detector screen view for a wavelength <0.01 mm")
    lh_pane(mo.vstack([mo.md(f"Pinned: {field.pinned_cell}"), lh_plotly(_fig)]), "right")
    return
'''


BALANCE = '''@app.cell
def _():
    import marimo as mo
    import plotly.graph_objects as go
    return go, mo

@app.cell
def _(go, mo):
    def _square(name):
        fig = go.Figure(go.Scatter(x=[0, 1], y=[0, 1]))
        fig.update_layout(title=name)
        fig.update_xaxes(range=[0, 1], constrain="domain")
        fig.update_yaxes(range=[0, 1], scaleanchor="x", scaleratio=1, constrain="domain")
        return lh_plotly(fig)
    mo.hstack([_square("Before"), _square("After")], widths="equal", wrap=True)
    return

@app.cell
def _(go):
    lh_plotly(go.Figure(go.Scatter3d(x=[0, 1, 2], y=[0, 1, 0], z=[0, 1, 2])))
    return
'''


# What a model writes: no imports, decorators, arguments, returns or layout wiring.
PLAIN = '''weight = mo.ui.slider(0, 6, value=2, label="Pull", show_value=True)
weight
# %%
board = lh_board(points={"A": (2, 2), "B": (8, 7)}, boxes=[(4, 6, 0, 3)], snap=1, label="Forces")
mo.vstack([mo.md("Drag A, B or the block."), board])
# %%
a, b = np.array(board.points["A"]), np.array(board.points["B"])
board.draw([dict(x=[a[0], b[0]], y=[a[1], b[1]])], heat=np.arange(100).reshape(10, 10))
gap = float(np.hypot(*(b - a)))
# %%
fig = go.Figure(go.Bar(x=["Distance", "Pull"], y=[gap, weight.value]))
fig.update_yaxes(range=[0, 14], title="Value")
mo.vstack([lh_plotly(fig), mo.md(f"Distance: {gap:.2f}")])
'''


TRACE = '''order = mo.ui.slider(1, 3, value=1, label="Weight", show_value=True)
order
# %%
s = lh_steps(graph={"S": {"A": 1, "B": order.value}, "A": {"G": 5}, "B": {"G": 1}})
s.add("Start at S.", on="S", lists={"Queue": ["S"]}, ask="Which node is next?")
s.add(f"B costs {order.value}, and this longer caption wraps onto more lines on a narrow card so that the height of the caption would change if it were not reserved for every step. " * 2, on="B", path="SB", lists={"Queue": ["A", "B", "G"]}, grids={"W": np.eye(4)})
s.add("Reach G.", on="G", path="SBG", lists={"Queue": []})
s
'''


VIEW = '''n = mo.ui.slider(1, 5, value=1, label="Height")
n
# %%
x, y = np.meshgrid(np.linspace(-1, 1, 20), np.linspace(-1, 1, 20))
t = np.linspace(-1, 1, 40)
fig = go.Figure(go.Surface(x=x, y=y, z=n.value * (x**2 - y**2)))
fig.add_scatter3d(x=t, y=0 * t, z=n.value * t**2, mode="lines")
lh_plotly(fig)
'''


def visible(frame, selector):
    node = frame.locator(selector).first
    node.wait_for(state="visible")
    return node


def painted(frame, selector):
    # A sized canvas alone can be the empty shell left behind by a failed lazy import.
    node = visible(frame, selector)
    node.scroll_into_view_if_needed()
    node.evaluate('''async canvas => {
        const ctx = canvas.getContext('2d');
        const end = performance.now() + 10000;
        do {
            const {width, height} = canvas;
            if (width && height) {
                const pixels = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
                if (pixels.some(color => color !== pixels[0])) return;
            }
            await new Promise(requestAnimationFrame);
        } while (performance.now() < end);
        throw Error('Empty canvas: ' + canvas.className);
    }''')


def math_marks(frame):
    param = visible(frame, '.latex-tangle__formula .katex-html [data-tangle-param="a"]')
    steps = frame.locator('.formula-animation__slot')
    expect(steps.first.locator('.katex-html')).to_have_text('2x+4=10')
    expect(steps.first).to_have_css('opacity', '1')
    frame.get_by_text('Solution index: 0', exact=True).wait_for()
    point = frame.locator('.js-plotly-plot .scatterlayer .points path.point').nth(2)
    point.wait_for()
    before = point.get_attribute('transform')
    plot = frame.locator('.js-plotly-plot').first
    # Plotly emits this group only after MathJax has typeset the title.
    frame.locator('.js-plotly-plot .gtitle-math-group svg path').first.wait_for(state='attached')
    if plot.evaluate('el => el.data[0].y[2]') != 6:
        raise AssertionError('wrong initial quadratic value')
    frame.wait_for_function('''() => [...document.querySelectorAll('marimo-tex')].some(tex => {
        const box = tex.shadowRoot?.querySelector('.katex-display'), math = box?.querySelector('.katex-html');
        return math?.textContent.includes('turning') && math.scrollWidth <= box.clientWidth + 1; })''')  # long math shrinks to its column
    param.press('Enter')
    editor = frame.locator('.latex-tangle__editor')
    editor.fill('2.5')
    editor.press('Enter')
    expect(point).not_to_have_attribute('transform', before)
    point.wait_for()
    if plot.evaluate('el => el.data[0].y[2]') != 10:
        raise AssertionError('coefficient edit did not update Plotly')
    frame.get_by_role('button', name='Next step', exact=True).click()
    expect(steps.nth(1)).to_have_css('opacity', '1')
    expect(steps.nth(1).locator('.katex-html')).to_have_text('2x=6')
    frame.get_by_text('Solution index: 1', exact=True).wait_for()


def drawing_marks(frame):
    painted(frame, 'marimo-anywidget canvas:not(.heatmap-select__canvas)')
    visible(frame, '.gd-canvas .gd-dots circle')
    visible(frame, 'svg path.link[d]')
    visible(frame, '.dd-scatter-svg:not(:has(.spline-curve-group)) circle.drawn')
    visible(frame, 'path.spline-curve[d]')
    visible(frame, 'circle.bezier-curve-point')
    painted(frame, 'canvas.heatmap-select__canvas')


def control_marks(frame):
    for label in ['Call', '0.50', 'Prior mean 0.50']:
        frame.locator('.tangle-value').get_by_text(label, exact=True).first.wait_for()
    expect(frame.locator('.circular-slider-label')).to_have_text(['45', '30 – 150'])
    expect(frame.locator('.play-slider-range')).to_have_value('2')
    expect(frame.locator('.item-label')).to_have_text(['Linear', 'Constant', 'Quadratic'])
    canvas = visible(frame, 'canvas[data-engine^="three.js"]')
    if not canvas.evaluate('''c => { const gl = c.getContext('webgl2');
        return gl && !gl.isContextLost() && !!gl.getParameter(gl.CURRENT_PROGRAM); }'''):
        raise AssertionError('ThreeWidget did not render a WebGL scene')
    painted(frame, '.pc-wrapper canvas')


def chart_marks(frame):
    painted(frame, 'marimo-vega canvas')
    frame.locator('marimo-table').get_by_text('South', exact=True).first.wait_for()
    painted(frame, 'marimo-data-editor canvas')
    visible(frame, 'marimo-mermaid svg g.node')
    visible(frame, 'img').evaluate('image => image.decode()')


def media_marks(frame):
    for selector in ['.lh-smooth-compare img', 'marimo-image-comparison img']:
        images = frame.locator(selector)
        expect(images).to_have_count(2)
        for image in images.all():
            image.evaluate('image => image.decode()')
            expect(image).to_have_js_property('naturalWidth', 240)
    expect(visible(frame, 'audio')).to_have_js_property('duration', 2)


def native_marks(frame):
    for selector in ['.katex-html .frac-line', 'marimo-slider [role=slider]', 'marimo-number input',
                     'marimo-radio [role=radio]', 'marimo-checkbox [role=checkbox]', 'dl dd']:
        visible(frame, selector)
    expect(frame.locator('marimo-range-slider [role=slider]')).to_have_count(2)
    expect(frame.locator('marimo-matrix td[data-testid^="matrix-cell-"]')).to_have_count(4)
    for label in ['Advance count', 'Commit prediction', 'Run fit', 'Measured voltage', 'Limit reached', 'Rise', 'Height']:
        frame.get_by_text(label, exact=True).first.wait_for()
    vote = frame.locator('marimo-form').filter(has_text='Commit vote')
    vote.get_by_role('radio', name='Yes', exact=True).click()
    vote.get_by_role('button', name='Commit vote', exact=True).click()
    frame.get_by_text('Recorded vote: Yes', exact=True).wait_for()
    frame.get_by_text('Inspect notes', exact=True).click()
    frame.get_by_role('region', name='Inspect notes').get_by_text('Raw observations', exact=True).wait_for()
    frame.get_by_text('Fit', exact=True).click()
    frame.get_by_text('Computed fit', exact=True).wait_for()


def narrow_marks(frame):
    painted(frame, 'canvas.heatmap-select__canvas')
    canvas = frame.locator('canvas.heatmap-select__canvas')
    fits = '''c => { const box = c.getBoundingClientRect(); return box.width > 0 && box.right <= innerWidth && Math.abs(c.width / devicePixelRatio - box.width) < 2; }'''
    if not canvas.evaluate(fits):
        raise AssertionError('heatmap does not fit a narrow card at its drawn scale')
    # The 20 drawn columns and rows end at the image's far corner, so its last cell must still be selectable.
    box = canvas.evaluate('''c => { const s = devicePixelRatio, x = c.getContext('2d'), w = c.width, h = c.height;
        const solid = (i, j) => x.getImageData(i, j, 1, 1).data[3] > 250; let right = w - 1, top = 0;
        while (right > 0 && !solid(right, Math.round(h * .3))) right--;
        while (top < h && !solid(right - 3, top)) top++;
        return [right / s, top / s]; }''')
    canvas.click(position={'x': box[0] - 4, 'y': box[1] + 4})
    frame.get_by_text('Pinned: (19, 19)', exact=True).or_(frame.get_by_text('Pinned: [19, 19]', exact=True)).wait_for()
    frame.wait_for_function('''() => { const root = document.querySelector('marimo-plotly')?.shadowRoot;
        const title = root?.querySelector('.gtitle')?.getBoundingClientRect(), legend = root?.querySelector('.legend')?.getBoundingClientRect();
        const chart = root?.querySelector('.main-svg')?.getBoundingClientRect();
        return title && legend && title.height > 25 && title.top >= chart.top && title.right <= chart.right && title.bottom <= legend.top + 2; }''')


def balance_marks(frame):
    # Square charts sit side by side with equal space on both sides of the pair.
    frame.wait_for_function('''() => { const boxes = [...document.querySelectorAll('marimo-plotly')].slice(0, 2)
            .map(host => host.shadowRoot?.querySelector('.main-svg')?.getBoundingClientRect());
        if (boxes.length < 2 || !boxes.every(Boolean)) return false;
        const [a, b] = boxes;
        return Math.abs(a.top - b.top) < 2 && b.left > a.right && b.left - a.right < 60 && Math.abs(a.left - (innerWidth - b.right)) < 24; }''')
    eye = '''() => { const {x, y, z} = document.querySelectorAll('marimo-plotly')[2].shadowRoot.querySelector('.js-plotly-plot')._fullLayout.scene._scene.getCamera().eye;
        return [x, y, z].map(value => value.toFixed(2)).join(); }'''
    canvas = visible(frame, '.gl-container canvas')
    # The card applies its final height once the output has settled.
    frame.page.wait_for_function('() => document.querySelector("iframe").clientHeight > 700')
    frame.page.wait_for_timeout(500)
    canvas.scroll_into_view_if_needed()
    start, box, mouse = frame.evaluate(eye), canvas.bounding_box(), frame.page.mouse
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    mouse.move(x, y)
    mouse.wheel(0, -100)
    frame.page.wait_for_timeout(300)
    if frame.evaluate(eye) != start:
        raise AssertionError('scrolling the page over a 3D view zoomed it')
    mouse.move(x, y)
    mouse.down()
    mouse.move(x + 60, y + 20, steps=6)
    mouse.up()
    frame.page.wait_for_timeout(300)
    if frame.evaluate(eye) == start:
        raise AssertionError('dragging did not turn the 3D view')
    frame.get_by_role('button', name='Reset view', exact=True).click()
    frame.page.wait_for_timeout(300)
    if frame.evaluate(eye) != start:
        raise AssertionError('Reset view did not restore the first camera')


MARKER = """n = mo.ui.slider(1, 5, value=1, label="Where")
mo.vstack([n, lh_formula(r"y = \\tangle{a}x + \\tangle{b}\\tangle{c} + \\tangle{d}^2", a=(-1, -3, 3, 1), b=(-2, -3, 3, 1), c=(4, 0, 5, 1), d=(-3, -5, 5, 1))])
# %%
fig = go.Figure(go.Scatter(x=[0, 6], y=[0, 6]))
fig.add_vline(x=n.value)
fig.add_annotation(x=n.value, y=5, text=f"at {n.value}", showarrow=False)
fig.add_annotation(x=0, y=1, text="A long note that starts at the left edge of the chart", showarrow=False)
fig.update_xaxes(range=[0, 6]).update_yaxes(range=[0, 6])
lh_plotly(fig)
"""


def marker_marks(frame):
    # Plotly's own update leaves a moved line and its label behind.
    slider = frame.locator('marimo-slider [role=slider]')
    where = '''() => { const p = document.querySelector('marimo-plotly').shadowRoot, r = s => p.querySelector(s)?.getBoundingClientRect().left;
        return [r('.shapelayer path'), r('.annotation')]; }'''
    visible(frame, '.main-svg')
    frame.page.wait_for_timeout(600)
    start = frame.evaluate(where)
    for _ in range(3):
        slider.press('ArrowRight')
    frame.page.wait_for_timeout(900)
    moved = [b - a for a, b in zip(start, frame.evaluate(where))]
    if min(moved) < 100 or abs(moved[0] - moved[1]) > 4:
        raise AssertionError(f'a moving line or label stayed behind: {moved}')
    if not frame.evaluate('''() => { const p = document.querySelector('marimo-plotly').shadowRoot, chart = p.querySelector('.main-svg').getBoundingClientRect();
        return [...p.querySelectorAll('.annotation')].every(note => note.getBoundingClientRect().left >= chart.left); }'''):
        raise AssertionError('a note runs off the edge of the chart')
    # A negative number after a plus reads as a subtraction, unless it is squared.
    expect(frame.locator('.latex-tangle__formula .katex-html')).to_have_text('y=−1x−24+−32')


def view_marks(frame):
    # The learner's view of a 3D chart survives moving a control, and Reset view still goes home.
    page, slider = frame.page, frame.locator('marimo-slider [role=slider]')
    plot = '''document.querySelector('marimo-plotly').shadowRoot.querySelector('.js-plotly-plot')'''
    eye = f'''() => {{ const {{x, y, z}} = {plot}._fullLayout.scene._scene.getCamera().eye; return [x, y, z]; }}'''
    canvas = visible(frame, '.gl-container canvas')
    page.wait_for_timeout(800)
    near = lambda a, b: max(abs(p - q) for p, q in zip(a, b)) < 0.05
    start, box = frame.evaluate(eye), canvas.bounding_box()
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 80, y + 10, steps=6)
    page.mouse.up()
    page.wait_for_timeout(400)
    turned = frame.evaluate(eye)
    if near(turned, start):
        raise AssertionError('dragging did not turn the 3D view')
    for value in ('2', '3'):
        slider.focus()
        slider.press('ArrowRight')
        frame.wait_for_function(f'''() => Math.max(...{plot}.data[1].customdata) === {value}''')
        page.wait_for_timeout(500)
        if not near(frame.evaluate(eye), turned):
            raise AssertionError(f'moving a control lost the 3D view: {turned} became {frame.evaluate(eye)}')
    frame.get_by_role('button', name='Reset view', exact=True).click()
    page.wait_for_timeout(400)
    slider.press('ArrowRight')
    page.wait_for_timeout(900)
    if not near(frame.evaluate(eye), start):
        raise AssertionError('Reset view did not stick after the next change')


def plain_marks(frame):
    page = frame.page
    frame.get_by_text('Distance: 7.81', exact=True).wait_for()
    slider = frame.locator('marimo-slider [role=slider]')
    pin, chart = visible(frame, '.lh-board g[data-key=A]'), visible(frame, 'marimo-plotly')
    if not frame.evaluate('''() => document.querySelector('marimo-plotly').getBoundingClientRect().left > innerWidth * .3'''):
        raise AssertionError('the chart is not beside the board')
    # One unit left with the keyboard, then a drag of the block: only the point changes the distance.
    pin.focus()
    pin.press('ArrowLeft')
    frame.get_by_text('Distance: 8.60', exact=True).wait_for()
    board, box = frame.locator('.lh-board svg').bounding_box(), pin.locator('circle').nth(1).bounding_box()
    x, y, unit = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2, board['width'] / 10
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 3 * unit, y - 5 * unit, steps=8)
    page.mouse.up()
    frame.get_by_text('Distance: 4.00', exact=True).wait_for()
    frame.get_by_role('button', name='Play through every value').click()
    expect(slider).to_have_attribute('aria-valuenow', '6', timeout=20000)
    frame.get_by_role('button', name='Play through every value').wait_for()
    # Reset keeps the old lesson on screen until the fresh one replaces it.
    page.get_by_role('button', name='Reset all controls').click()
    page.wait_for_function("document.querySelectorAll('iframe').length === 2")
    page.wait_for_function("document.querySelectorAll('iframe').length === 1")
    fresh = frame_of(page)
    fresh.get_by_text('Distance: 7.81', exact=True).wait_for()
    expect(fresh.locator('marimo-slider [role=slider]')).to_have_attribute('aria-valuenow', '2')
    # Arrow keys walk the lessons in full screen, from the page and from inside a lesson.
    page.evaluate('void mountAgain()')
    page.get_by_role('button', name='Expand visualizer').first.click()
    place = page.locator('[data-expanded=true] .lh-marimo-place')
    expect(place).to_have_text('1 / 2')
    page.keyboard.press('ArrowRight')
    expect(place).to_have_text('2 / 2')
    # Opening a lesson in full screen starts it even if it was still off screen.
    loaded = page.locator('[data-expanded=true] iframe.lh-marimo-loaded')
    loaded.wait_for()
    second = loaded.element_handle().content_frame()
    second.get_by_text('Drag A, B or the block.').click()
    page.keyboard.press('ArrowLeft')
    expect(place).to_have_text('1 / 2')
    page.keyboard.press('Escape')
    expect(page.locator('[data-expanded=true]')).to_have_count(0)


def trace_marks(frame):
    root, count = visible(frame, '.lh-steps'), frame.locator('.lh-steps .count')
    says = frame.locator('.lh-steps .say > div:not([aria-hidden=true])')
    expect(count).to_have_text('1 / 3')
    frame.page.wait_for_timeout(500)
    tall = root.evaluate('e => e.clientHeight')
    frame.get_by_role('button', name='Next step', exact=True).click()
    expect(says).to_contain_text('B costs 1')
    expect(frame.locator('.lh-steps .node.on')).to_have_text('B')
    frame.page.keyboard.press('ArrowRight')
    expect(count).to_have_text('3 / 3')
    expect(frame.locator('.lh-steps .edge.path')).to_have_count(2)
    if root.evaluate('e => e.clientHeight') != tall:
        raise AssertionError('the lesson changed height while stepping')
    frame.page.keyboard.press('ArrowLeft')
    # Changing a control replays the algorithm at the same step.
    slider = frame.locator('marimo-slider [role=slider]')
    slider.focus()
    slider.press('ArrowRight')
    expect(says).to_contain_text('B costs 2')
    expect(count).to_have_text('2 / 3')


# Record production CSP rejections too: a blocked CDN attempt must not count as a clean offline render.
MONITOR = '''
window.offlineViolations = [];
addEventListener('securitypolicyviolation', event => {
    if (event.disposition === 'enforce' && /^(https?|wss?):/.test(event.blockedURI)) {
        window.offlineViolations.push([event.effectiveDirective, new URL(event.blockedURI).hostname]);
    }
});
'''


def sentinel(frame):
    # Keep the route guards active. Only enforced CSP events, not a failed request or DNS error, pass.
    # Playwright replaces WebSocket for its own guard; connect-src covers both APIs.
    frame.evaluate('''() => {
        fetch('https://fetch.invalid/probe').catch(() => {});
        new Image().src = 'https://image.invalid/probe';
    }''')
    frame.wait_for_function('''() => [['connect-src','fetch.invalid'], ['img-src','image.invalid']].every(([rule, host]) =>
            offlineViolations.some(([r, h]) => r === rule && h === host))''', timeout=5000)


def check(browser, boot, request, name, source, marks):
    item = request({'title': name, 'source': source})
    if not item.get('ok'):
        raise AssertionError('admission: ' + redact(item.get('error')))
    context = browser.new_context(service_workers='block', viewport={'width': 360 if name == 'narrow' else 1040, 'height': 900})
    errors, diagnostics = [], []
    try:
        allowed = {('127.0.0.1', boot['shell_port']), ('127.0.0.1', urlsplit(boot['runtime']['baseUrl']).port)}
        external_guard(context, errors, allowed)
        context.add_init_script(MONITOR)
        if name == 'math':
            # Hold MathJax until the chart has drawn, so the late-load redraw is exercised.
            def late(route):
                frame_of(page).locator('.js-plotly-plot .gtitle').first.wait_for(state='attached')
                route.continue_()
            context.route('**/mathjax/tex-mml-svg.js', late)
        page = context.new_page()
        page.set_default_timeout(TIMEOUT)
        page.on('pageerror', lambda exc: errors.append(redact(exc)))
        page.on('console', lambda msg: diagnostics.append(redact(msg.text)) if msg.type == 'error' else None)
        page.on('response', lambda r: errors.append(f'HTTP {r.status}: {redact(urlsplit(r.url).path)}') if r.status >= 400 else None)
        mount(page, boot, item, 'light')
        frame = frame_of(page)
        marks(frame)
        frame = frame_of(page)
        frame.evaluate('async () => { await document.fonts.ready; await new Promise(requestAnimationFrame); }')
        for current in page.frames:
            errors.extend(f'CSP: {rule} {host}' for rule, host in current.evaluate('window.offlineViolations || []'))
        if name == 'math':
            sentinel(frame)
    except Exception as exc:
        errors.append(redact(exc))
        if 'frame' in locals() and not frame.is_detached():
            diagnostics.append(redact(frame.locator('body').inner_text(timeout=2000)))
    finally:
        context.close()
    if errors:
        raise AssertionError('\n'.join(dict.fromkeys(errors + diagnostics)))


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--data', type=Path, required=True, help='disposable data directory containing the preinstalled .venv')
    cli.add_argument('--only', help='run one group')
    cli.add_argument('--chromium', type=Path, required=True, help='installed Chromium executable')
    args = cli.parse_args()
    data = args.data.resolve()
    venv = data / '.venv'
    python = venv / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if not python.is_file() or not (venv / '.lh-marimo-0.25.2-v2').is_file() or (data / '.lh-env.json').exists():
        cli.error('expected a preinstalled .venv with its readiness marker and no alternate environment pointer')
    os.environ.update(UV_OFFLINE='1', UV_PYTHON_DOWNLOADS='never', PIP_NO_INDEX='1')
    groups = [('math', MATH, math_marks), ('drawing', DRAW, drawing_marks), ('controls', CONTROLS, control_marks),
              ('charts', CHARTS, chart_marks), ('media', MEDIA, media_marks), ('native', NATIVE, native_marks),
              ('narrow', NARROW, narrow_marks), ('balance', BALANCE, balance_marks), ('view', VIEW, view_marks), ('marker', MARKER, marker_marks), ('plain', PLAIN, plain_marks), ('trace', TRACE, trace_marks)]
    failed = False
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw, shell_server() as port:
        with backend(HERE.parents[1], data, Path(tmp) / 'backend.stderr') as (boot, request), \
                pw.chromium.launch(executable_path=str(args.chromium.resolve()), args=['--enable-unsafe-swiftshader']) as browser:
            boot['shell_port'] = port
            for name, source, marks in groups:
                if args.only and name != args.only:
                    continue
                try:
                    check(browser, boot, request, name, source, marks)
                except Exception as exc:
                    print(f'FAIL {name}: {exc}', file=sys.stderr, flush=True)
                    failed = True
                else:
                    print(f'PASS {name}', flush=True)
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
