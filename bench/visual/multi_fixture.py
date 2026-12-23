"""Reconstructed public lesson workloads, NOT Yusuf's original saved notebooks."""
from textwrap import dedent
from families import FAMILIES

PID={**FAMILIES["P01"], "title":"PID step response", "expected":["Position at 0.5 s: 0.3174 m","Position at 0.5 s: 0.5002 m"]}
s=PID["source"].replace("import math","import numpy as np\n    from scipy import signal").replace("_kp = 2 if change.value else 1","_kp = 4 if change.value else 2")
a=s.index("    # Plant "); b=s.index("    _fig =",a)
# PID on G(s)=1/(s²+.5s+1), Ki=1 and Kd=.25; there are no derivative kicks hidden in the oracle.
# Oracle constants computed independently from inverse Laplace, not by executing the fixture:
# L^-1{(.25s²+Kp*s+1)/(s*(s³+.75s²+(1+Kp)*s+1))}(0.5).
PID["source"]=s[:a]+'''    _t, _x = signal.step(signal.TransferFunction([.25,_kp,1],[1,.75,1+_kp,1]), T=np.linspace(0,4,81))
    _t, _x = _t.tolist(), _x.tolist()
'''+s[b:]
PID["plot_check"]={**PID["plot_check"],"initial":.31737301138250454,"changed":.50018397337388356}
SIM={**FAMILIES["V02"],"title":"Simpson's paradox"}
# A real marimo table intentionally stresses the same visible dtype/chrome that the user reported.
s=SIM["source"]; a=s.index("    _rows="); b=s.index("    mo.vstack([_table",a)
SIM["source"]=s[:a]+'''    _table=mo.ui.table(_subset)
'''+s[b:]
SIM.pop("plot_check")
FIN={"title":"Black–Scholes pricing","expected":["Call value: 10.45","Call value: 17.66"],"action":{"role":"checkbox","name":"Raise spot to 110","key":"Space"},
     "mark":".js-plotly-plot .scatterlayer .js-line","also":"canvas.heatmap-select__canvas","plot_check":{"type":"plotly-point","selector":".js-plotly-plot","trace":1,"index":0,"axis":"y","initial":10.450583572185565,"changed":17.662953740590453,"atol":1e-5},
     "source":dedent('''
        @app.cell
        def _():
            import marimo as mo
            import numpy as np
            from scipy.stats import norm
            def value(s, vol=.20):
                d1=(np.log(s / 100.)+.05+vol**2/2)/vol
                return s * norm.cdf(d1) - 100.*np.exp(-.05)*norm.cdf(d1-vol)
            return mo, np, value

        @app.cell
        def _(mo, np, value):
            from wigglystuff import HeatmapSelect
            probe=mo.ui.anywidget(HeatmapSelect(np.array([[value(s,v) for s in [90.,100.,110.]] for v in [.1,.2,.3]]),
                x_range=(90,110),y_range=(.1,.3),x_label="Spot",y_label="Volatility",cmap="cividis",cell_width=48,cell_height=30))
            change=mo.ui.checkbox(label="Raise spot to 110")
            mo.vstack([mo.md("### What happens to the call when the stock rises?"), change,probe])
            return change, probe

        @app.cell
        def _(mo, np, change, probe, value):
            import plotly.graph_objects as go
            _spot=110. if change.value else 100.
            _grid=np.linspace(70.,130.,41)
            _fig=go.Figure(go.Scatter(x=_grid.tolist(),y=value(_grid).tolist(),mode="lines",name="Call value"))
            _fig.add_scatter(x=[_spot],y=[float(value(_spot))],mode="markers",name="Current spot")
            _fig.update_xaxes(title="Spot"); _fig.update_yaxes(title="Call value")
            _pin=probe.pinned_cell
            mo.vstack([lh_plotly(_fig),mo.md(f"Call value: {value(_spot):.2f}"),mo.md("Pick a heatmap cell." if _pin is None else f"Pinned row {_pin[0]}, column {_pin[1]}")])
            return
     ''').strip()+"\n"}
CASES={"pid":PID,"simpson":SIM,"finance":FIN}
