import { normalizeNotebookSource } from "../../src/notebook-ops.ts";

export const SAMPLE_ML_NOTEBOOK = normalizeNotebookSource(String.raw`@app.cell
def _():
    import marimo as mo
    import numpy as np
    import plotly.graph_objects as go
    return go, mo, np


@app.cell
def _(mo):
    rate = mo.ui.slider(0.02, 0.65, step=0.01, value=0.18, label="Learning rate η", show_value=True)
    momentum = mo.ui.slider(0.0, 0.92, step=0.02, value=0.55, label="Momentum β", show_value=True)
    steps = mo.ui.number(start=5, stop=80, step=1, value=25, label="Iterations")
    mo.vstack([
        mo.md(r"""
        ## When does momentum help?

        Consider $L(x, y) = \tfrac{1}{2}(x^2 + 8y^2)$, where curvature along $y$ is $8\times$ steeper than along $x$.
        Scrub the **learning rate $\eta$** past the stability boundary, then raise **momentum $\beta$** to see whether it rescues convergence.
        """),
        mo.hstack([rate, momentum, steps], justify="start", align="end", wrap=True, gap=1.25),
    ])
    return momentum, rate, steps


@app.cell
def _(go, mo, momentum, np, rate, steps):
    _is_dark = lh_dark()
    _lr = float(rate.value)
    _beta = float(momentum.value)
    _n = max(1, int(steps.value or 25))

    _pos = np.array([2.4, 1.8], dtype=float)
    _vel = np.zeros(2, dtype=float)
    _path = [_pos.copy()]
    for _ in range(_n):
        _grad = np.array([_pos[0], 8.0 * _pos[1]])
        _vel = _beta * _vel - _lr * _grad
        _pos = _pos + _vel
        if float(np.max(np.abs(_pos))) > 12.0:
            _path.append(_pos)
            break
        _path.append(_pos.copy())
    _path = np.array(_path)
    _z = 0.5 * (_path[:, 0] ** 2 + 8.0 * _path[:, 1] ** 2)

    _gx = np.linspace(-3.0, 3.0, 56)
    _gy = np.linspace(-2.2, 2.2, 56)
    _X, _Y = np.meshgrid(_gx, _gy)
    _Z = 0.5 * (_X ** 2 + 8.0 * _Y ** 2)

    _cscale = ["#151c24", "#1b3648", "#24536b"] if _is_dark else ["#fafcfd", "#e3eff4", "#bdd9e6"]
    _trajectory = "#fcd34d" if _is_dark else "#92400e"
    _fig = go.Figure()
    _fig.add_trace(go.Contour(
        x=_gx, y=_gy, z=_Z,
        colorscale=_cscale,
        contours={"showlabels": True, "labelfont": {"size": 10, "color": "#f8fafc" if _is_dark else "#0f172a"}},
        line={"width": 1, "color": "rgba(255,255,255,0.22)" if _is_dark else "rgba(15,23,42,0.2)"},
        showscale=False,
        hovertemplate="x = %{x:.2f}<br>y = %{y:.2f}<br>L = %{z:.2f}<extra></extra>",
    ))
    _fig.add_trace(go.Scatter(
        x=_path[:, 0], y=_path[:, 1],
        mode="lines+markers",
        line={"color": _trajectory, "width": 2.5},
        marker={"size": 6, "color": _trajectory,
                "line": {"color": "#151c24" if _is_dark else "#ffffff", "width": 1}},
        hovertemplate="step %{pointNumber}<br>(%{x:.2f}, %{y:.2f})<extra></extra>",
        name="Trajectory",
    ))
    _fig.add_trace(go.Scatter(
        x=[0.0], y=[0.0], mode="markers",
        marker={"size": 12, "symbol": "star", "color": "#34d399",
                "line": {"color": "#ffffff" if _is_dark else "#0f172a", "width": 1.5}},
        hovertemplate="Minimum (0, 0)<extra></extra>",
        showlegend=False,
    ))
    _fig.update_layout(
        xaxis={"title": "x (flat)", "range": [-3.0, 3.0]},
        yaxis={"title": "y (steep, 8×)", "range": [-2.2, 2.2]},
        showlegend=False,
    )
    _lr_limit = 2.0 * (1.0 + _beta) / 8.0
    _limit = rf"$\eta_{{\max}} = 2(1+\beta)/8 = {_lr_limit:.4f}$"
    if abs(_lr - _lr_limit) < 1e-9:
        _note = rf"**At the boundary** ({_limit}), the steep coordinate keeps oscillating instead of converging."
    elif _lr > _lr_limit:
        _note = rf"**Diverging.** The learning rate exceeds {_limit}. Each swing along $y$ grows."
    else:
        _note = rf"**Converging.** After {_n} steps the loss is {_z[-1]:.4g}, from {_z[0]:.2f} initially. The learning rate is below {_limit}."
    mo.vstack([
        lh_plotly(_fig, height=385),
        mo.md(_note),
    ])
    return
`).code;
