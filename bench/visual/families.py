"""Public development stimuli, not a held-out reserve or a learning-effect estimate.

`expected` constants are independent of the code constructing each notebook:
do not derive them by executing that code. Each family has a deterministic,
named keyboard action. Precisely scoped pointer/widget limits are recorded per
family; a successful keyboard trial is not a claim about every input modality.
"""
from textwrap import dedent, indent

FAMILIES = {}


def _family(key, title, label, expected, mark, body, *, intro="", extra="", args="",
            control=None, role="checkbox", press="Space", plot_check=None, coverage=None):
    args = ", " + args if args else ""
    source = (
        "@app.cell\ndef _():\n    import marimo as mo\n    return (mo,)\n\n"
        "@app.cell\ndef _(mo):\n"
        + indent((control or f"change = mo.ui.checkbox(label={label!r})") + "\n"
                 + f"mo.vstack([mo.md({('### ' + title)!r}), change])\nreturn (change,)", "    ")
        + "\n\n" + (dedent(extra).strip() + "\n\n" if extra else "")
        + f"@app.cell\ndef _(mo, change{args}):\n"
        + indent(dedent(body).strip() + "\nreturn", "    ") + "\n"
    )
    FAMILIES[key] = {
        "source": source, "expected": list(expected), "action": {"role": role, "name": label, "key": press},
        "mark": mark, "description": intro or title,
        **({"plot_check": plot_check} if plot_check is not None else {}),
        **({"coverage": coverage} if coverage else {}),
    }


def _point(trace, index, axis, initial, changed, atol=1e-8):
    return {"type": "plotly-point", "selector": ".js-plotly-plot", "trace": trace, "index": index,
            "axis": axis, "initial": initial, "changed": changed, "atol": atol}


_family("N01", "How many tiles make the square?", "Increase side length",
        ("Side length 2: 4 square units", "Side length 3: 9 square units"), "output[data-area]",
        """
        _n = 3 if change.value else 2
        _area = _n ** 2
        mo.Html(f'<output data-area="{_area}">Side length {_n}: {_area} square units</output>')
        """,
        plot_check={"selector":"output[data-area]", "attr":"data-area","initial":"4","changed":"9"},
        coverage="Tiny one-output workload; no chart expected.")


_family("M01", "Where does the first state move in one step?", "Use alternate transition row",
        ("Next probability in B: 0.25", "Next probability in B: 0.75"), ".js-plotly-plot .barlayer path",
        """
        import numpy as np
        import plotly.graph_objects as go
        _T = np.asarray(transition.value,dtype=float).copy()
        if not np.allclose(_T.sum(axis=1),1):
            mo.stop(True, mo.md("Each transition row must sum to one."))
        if change.value:
            _T[0] = _T[0, ::-1].copy()
        _result = np.array([1., 0.]) @ _T
        _fig = go.Figure(go.Bar(x=["A","B"], y=_result.tolist(), name="Next state"))
        _fig.update_yaxes(title="Probability", range=[0,1])
        mo.vstack([lh_plotly(_fig), mo.md(f"Next probability in B: {_result[1]:.2f}")])
        """, extra="""
        @app.cell
        def _(mo):
            transition=mo.ui.matrix([[.75,.25],[.5,.5]],min_value=0.,max_value=1.,step=.25,
                                     precision=2,label="Transition probabilities")
            transition
            return (transition,)
        """, args="transition",plot_check=_point(0,1,"y",.25,.75),
        coverage="Mutable native transition matrix feeds actual computation. Keyboard action swaps its first row; does not prove pointer/keyboard grid editing.")


_family("P01", "How does proportional gain change the step response?", "Double proportional gain",
        ("Position at 0.5 s: 0.3161 m", "Position at 0.5 s: 0.5179 m"), ".js-plotly-plot .scatterlayer .js-line",
        """
        import math
        import plotly.graph_objects as go
        _kp = 2 if change.value else 1
        # Plant 1/(s+1), unity feedback, P-only controller, unit reference, zero initial state.
        _t = [i / 20 for i in range(81)]
        _x = [_kp/(1+_kp) * (1-math.exp(-(1+_kp)*s)) for s in _t]
        _fig = go.Figure(go.Scatter(x=_t, y=_x, mode="lines", name="Current response"))
        _fig.add_hline(y=1, line_dash="dash", annotation_text="Target: 1 m")
        _fig.update_xaxes(title="Time (s)",range=[0,4])
        _fig.update_yaxes(title="Position (m)",range=[0,1.1])
        mo.vstack([lh_plotly(_fig),mo.md(f"Position at 0.5 s: {_x[10]:.4f} m")])
        """, plot_check=_point(0,10,"y",.3160602794,.5179132266),
        coverage="Analytically solvable P-only slice of the PID family, with fixed plant/reference. Does not certify full PID tuning.")


_family("E01", "How does a second harmonic change the wave at one eighth of a turn?",
        "Add second harmonic", ("Amplitude at 1/8 turn: 0.707", "Amplitude at 1/8 turn: 1.207"),
        ".js-plotly-plot .scatterlayer .js-line",
        r"""
        import math
        import plotly.graph_objects as go
        _a = .5 if change.value else 0
        _t = [k/64 for k in range(65)]
        _y = [math.sin(math.tau*s)+_a*math.sin(2*math.tau*s) for s in _t]
        _fig = go.Figure(go.Scatter(x=_t,y=_y,mode="lines",name="Harmonic sum"))
        _fig.update_xaxes(title="Phase (turns)",range=[0,1])
        _fig.update_yaxes(title="Amplitude",range=[-1.6,1.6])
        mo.vstack([mo.md(r"$y=\sin(2\pi t)+a\sin(4\pi t)$"),lh_plotly(_fig),
                   mo.md(f"Amplitude at 1/8 turn: {_y[8]:.3f}")])
        """, plot_check=_point(0,8,"y",.7071067811865476,1.2071067811865475),
        coverage="Offline equation plus a native coefficient control; deliberately not the CDN-dependent TangleLatex drag path.")


_family("E02", "Where does the chain rule add an extra factor?", "Expand inner derivative",
        ("Slope at x = 2: pending", "Slope at x = 2: 12"), ".katex",
        r"""
        _equation = r"$f(x)=(2x-1)^2$"
        _step = r"$f'(x)=2(2x-1)\cdot 2$" if change.value else r"$f'(x)=2(2x-1)\cdot g'(x)$"
        _value = str(2*(2*2-1)*2) if change.value else "pending"
        mo.vstack([mo.md(_equation), mo.md(_step), mo.md(f"Slope at x = 2: {_value}")])
        """, coverage="Native symbolic step disclosure; does not test FormulaAnimation transport.")


_family("P02", "How does changing prey at t=0 change instantaneous growth?", "Add one prey at start",
        ("Initial prey growth: +1.0 per day", "Initial prey growth: +1.5 per day"),
        ".js-plotly-plot .scatterlayer .js-line",
        """
        import plotly.graph_objects as go
        _prey0 = float(puck.x[0]) + int(change.value)
        _pred0 = float(puck.y[0])
        _x, _y = [_prey0], [_pred0]
        for _i in range(40):
            _p, _q = _x[-1], _y[-1]
            _x.append(_p + .025 * _p * (1 - .5 * _q))
            _y.append(_q + .025 * _q * (.25 * _p - .75))
        _fig = go.Figure(go.Scatter(x=_x, y=_y, mode="lines", name="Predator/prey trajectory"))
        _fig.update_xaxes(title="Prey",range=[0,6])
        _fig.update_yaxes(title="Predators",range=[0,4])
        _rate = _prey0 * (1-.5*_pred0)
        mo.vstack([lh_plotly(_fig), mo.md(f"Initial prey growth: {_rate:+.1f} per day")])
        """, extra="""
        @app.cell
        def _(mo):
            from wigglystuff import ChartPuck
            def _draw(ax, puck):
                ax.set(xlabel="Initial prey",ylabel="Initial predators",xlim=(0,5),ylim=(0,3))
                ax.axvline(3,color="gray",ls="--")
            puck = mo.ui.anywidget(ChartPuck.from_callback(_draw,(0,5),(0,3),x=2.,y=1.,figsize=(3.0,2.0)))
            puck
            return (puck,)
        """, args="puck", plot_check=_point(0,0,"x",2,3),
        coverage="ChartPuck sets initial coordinates; automated check changes the same prey coordinate by one via keyboard. Drag hit-testing needs separate pointer evidence.")


_family("V01", "What changes when calibration gain doubles?", "Double calibration slope",
        ("Corrected displacement: 4 mm", "Corrected displacement: 8 mm"),
        ".js-plotly-plot .scatterlayer .js-line",
        """
        from plotly.subplots import make_subplots
        import plotly.graph_objects as go
        _gain = 2 if change.value else 1
        _fig=make_subplots(rows=3, cols=1,shared_xaxes=True,vertical_spacing=.10)
        for _row, _base, _label in [(1,[0,2,4],"Corrected displacement (mm)"),(2,[1,2,3],"Velocity estimate (mm/s)"),(3,[0,1,1],"Acceleration estimate (mm/s²)")]:
            _fig.add_trace(go.Scatter(x=[0,1,2],y=[v*_gain for v in _base],mode="lines+markers",name=_label),row=_row,col=1)
            _fig.update_yaxes(title_text=_label,range=[0,9],row=_row,col=1)
        _fig.update_xaxes(title_text="Elapsed measurement time (s)",row=3,col=1)
        mo.vstack([lh_plotly(_fig,height=430),mo.md(f"Corrected displacement: {_fig.data[0].y[-1]} mm")])
        """, plot_check=_point(0,2,"y",4,8))


_family("V02", "Can a subgroup slope reverse the pooled result?", "Restrict to cohort A",
        ("OLS slope: -0.882", "OLS slope: +1.000"), "marimo-vega canvas, marimo-vega svg, .vega-embed canvas, .vega-embed svg",
        """
        import numpy as np
        _subset = brush.value
        if _subset is None or len(_subset)==0:
            _subset=observations
        if change.value:
            _subset=_subset[_subset.cohort=="A"]
        _valid=len(_subset)>=2 and _subset.time.nunique()>1
        _slope = float(np.polyfit(_subset.time,_subset.score,1)[0]) if _valid else None
        _message=f"OLS slope: {_slope:+.3f}" if _valid else "Select two distinct times."
        _rows="".join(f"<tr><td>{row.cohort}</td><td>{row.time}</td><td>{row.score}</td></tr>" for row in _subset.itertuples())
        _table=mo.Html(f'<table data-selected-count="{len(_subset)}"><caption>Selected observations</caption><thead><tr><th>Cohort</th><th>Time</th><th>Score</th></tr></thead><tbody>{_rows}</tbody></table>')
        mo.vstack([_table,mo.md(_message)])
        """, extra="""
        @app.cell
        def _(mo):
            import pandas as pd
            import altair as alt
            observations=pd.DataFrame({"time":[0,1,4,5],"score":[4,5,0,1],"cohort":["A","A","B","B"]})
            _vis=(alt.Chart(observations).mark_point(filled=True,size=90)
                  .encode(x=alt.X("time:Q",scale=alt.Scale(domain=[-0.5,5.5])),y=alt.Y("score:Q",scale=alt.Scale(domain=[-0.5,5.5])),
                          color="cohort:N",shape="cohort:N").properties(width="container",height=200))
            brush=mo.ui.altair_chart(_vis,chart_selection="interval",legend_selection=False)
            brush
            return brush,observations
        """,args="brush, observations",plot_check={"selector":"table[data-selected-count]","attr":"data-selected-count","initial":"4","changed":"2"},
        coverage="Real Altair interval brush feeds selected observations, slope and table; keyboard action restricts to cohort A as an independent equivalent for the tested subgroup. No automated pass for arbitrary pointer rectangle or Vega canvas pixels.")

_family("V03", "What is the potential at each probe coordinate?", "Move probe right",
        ("Potential at probe: 12 V", "Potential at probe: 14 V"), "canvas.heatmap-select__canvas",
        """
        _row, _col = (probe.pinned_cell if mouse_mode.value and probe.pinned_cell is not None
                      else tuple(position.value))
        _col = min(_col + int(change.value), 2)
        _v = int(field[_row, _col])
        # Expose the selected cell and the *entire* quantitative scale; not a substitute
        # for testing canvas ticks. For clarity, this probe never alters the underlying map.
        _out = mo.Html(f'<output data-probe="{_row},{_col}">Row {_row}, column {_col}: {_v} V</output>')
        mo.vstack([_out, mo.md(f"Potential at probe: {_v} V"),mo.md("Potential scale: 10 to 18 V. Columns 0 to 2; rows 0 to 2.")])
        """, extra="""
        @app.cell
        def _(mo):
            import numpy as np
            from wigglystuff import HeatmapSelect
            field=np.array([[10+2*r+2*c for c in range(3)] for r in range(3)])
            probe=mo.ui.anywidget(HeatmapSelect(field,x_range=(0,2),y_range=(0,2),
                x_label="Column",y_label="Row",cmap="cividis",vmin=10,vmax=18,cell_width=46,cell_height=46))
            position=mo.ui.dropdown({f"Row {r}, column {c}":(r,c) for r in range(3) for c in range(3)},
                                    value="Row 1, column 0", label="Keyboard probe coordinates")
            mouse_mode=mo.ui.checkbox(label="Use pinned canvas coordinate")
            mo.vstack([probe,mouse_mode,position])
            return field, mouse_mode, position, probe
        """,args="field, mouse_mode, position, probe",
        plot_check={"selector":"output[data-probe]", "attr":"data-probe","initial":"1,0","changed":"1,1"},
        coverage="Real wigglystuff HeatmapSelect canvas, exact numeric equivalent for all nine coordinates independently of pointer pins. A checked text value is not a passed canvas glyph/contrast or pointer test; light tick pixels require independent audit. No widget CSS/JS override.")

_family("G01", "What happens to the shortest path when the central tile closes?", "Block the central tile",
        ("Shortest path: 2 steps", "Shortest path: 4 steps"), ".js-plotly-plot .scatterlayer .js-line",
        """
        import networkx as nx
        import plotly.graph_objects as go
        _g = nx.grid_2d_graph(3,3)
        _blocked = {tuple(dot) for dot in board.dots}
        if change.value:
            _blocked.add((1,1))
        _g.remove_nodes_from(_blocked)
        _s, _e=(1,0),(1,2)
        _path=nx.shortest_path(_g,_s,_e) if _s in _g and _e in _g and nx.has_path(_g,_s,_e) else []
        _count=str(len(_path)-1) if _path else "no route"
        _fig=go.Figure(go.Scatter(x=[c for r,c in _path],y=[r for r,c in _path],mode="lines+markers",name="Route"))
        _fig.update_xaxes(range=[-.3,2.3],dtick=1,title="Column");_fig.update_yaxes(range=[2.3,-.3],dtick=1,title="Row")
        mo.vstack([lh_plotly(_fig),mo.md(f"Shortest path: {_count} steps")])
        """, extra="""
        @app.cell
        def _(mo):
            from wigglystuff import GridDraw
            board=mo.ui.anywidget(GridDraw(rows=2,cols=2,width=180,height=180))
            board
            return (board,)
        """, args="board", coverage="Dots block grid sites, not line barriers. Keyboard action is equivalent to setting the center blocked; pointer drawing is not covered.")


_family("G02", "Does adding an edge make an isolated vertex reachable?", "Connect B to C",
        ("A to C: unreachable", "A to C: 2 edges"), ".js-plotly-plot .barlayer path",
        """
        import networkx as nx
        import plotly.graph_objects as go
        _g=lh_graph_from(graph)
        if change.value:
            _g.add_edge("B","C")
        _dist=nx.single_source_shortest_path_length(_g,"A")
        _desc=f"{_dist['C']} edges" if "C" in _dist else "unreachable"
        _fig=go.Figure(go.Bar(x=["A","B","C"],y=[int(n in _dist) for n in ["A","B","C"]],name="Reachable from A"))
        _fig.update_yaxes(range=[0,1.1],tickvals=[0,1],ticktext=["No","Yes"],title="Reachable")
        mo.vstack([lh_plotly(_fig),mo.md(f"A to C: {_desc}")])
        """, extra="""
        @app.cell
        def _(mo):
            from wigglystuff import EdgeDraw
            graph=mo.ui.anywidget(EdgeDraw(names=["A","B","C"],links=[("A","B")],directed=True,width=250,height=180))
            graph
            return (graph,)
        """, args="graph", plot_check=_point(0,2,"y",0,1),
        coverage="Mutable graph plus deterministic keyboard edge insertion. Does not certify drag-link authoring or weighted shortest paths.")


_family("M02", "What information does a rank-one SVD discard?", "Retain second component",
        ("Squared reconstruction error: 4.00", "Squared reconstruction error: 0.00"),
        "marimo-image-comparison img",
        """
        import numpy as np
        import plotly.graph_objects as go
        _a=np.diag([4.,2.,0.])
        _u,_s,_vt=np.linalg.svd(_a,full_matrices=False)
        _r=2 if change.value else 1
        _rec=(_u[:,:_r]*_s[:_r])@_vt[:_r,:]
        _error=float(np.sum((_a-_rec)**2))
        def _rgb(m):
            g=np.kron(np.rint(m/4*255).clip(0,255).astype(np.uint8),np.ones((16,16),np.uint8))
            return np.repeat(g[:,:,None],3,axis=2)
        _fig=go.Figure(go.Bar(x=[1,2,3],y=[v if i<_r else 0 for i,v in enumerate(_s)],name="Retained spectrum"))
        _fig.update_yaxes(range=[0,4.5],title="Singular value");_fig.update_xaxes(dtick=1,title="Component")
        mo.vstack([mo.md("Original versus reconstruction"), mo.image_compare(_rgb(_a),_rgb(_rec),width="100%"),
                   lh_plotly(_fig,height=200),mo.md(f"Squared reconstruction error: {_error:.2f}")])
        """, plot_check=_point(0,1,"y",0,2),
        coverage="Checks a second retained singular value, rank control and squared error. No image-similarity score or proof that the comparison handle worked.")


_family("A01", "Does adding an octave increase the signal power?", "Add 440 Hz harmonic",
        ("Waveform RMS: 0.3536", "Waveform RMS: 0.3953"), "audio",
        """
        import numpy as np
        import plotly.graph_objects as go
        _rate=8800
        _t=np.arange(_rate,dtype=float)/_rate
        _b=.25 if change.value else 0.
        _wave=.5*np.sin(2*np.pi*220*_t)+_b*np.sin(2*np.pi*440*_t)
        _rms=float(np.sqrt(np.mean(_wave**2)))
        _fig=go.Figure(go.Bar(x=[220,440],y=[.5,_b],name="Harmonic amplitude"))
        _fig.update_xaxes(title="Frequency (Hz)");_fig.update_yaxes(title="Amplitude",range=[0,.6])
        mo.vstack([mo.audio(src=_wave,rate=_rate,normalize=False), lh_plotly(_fig,height=200),
                   mo.md(f"Waveform RMS: {_rms:.4f}")])
        """, plot_check=_point(0,1,"y",0,.25),
        coverage="Audio element and frequency/amplitude values, not audible quality, volume calibration, or autoplay.")


_family("D01", "Where does the basis vector land after a quarter turn?", "Rotate about the z-axis",
        ("Basis endpoint: (1, 0, 0)", "Basis endpoint: (0, 1, 0)"), ".js-plotly-plot .scatterlayer .js-line",
        """
        import numpy as np
        import plotly.graph_objects as go
        _mat=np.array([[0,-1,0],[1,0,0],[0,0,1]]) if change.value else np.eye(3,dtype=int)
        _v=_mat@np.array([1,0,0])
        _fig=go.Figure(go.Scatter(x=[0,int(_v[0])],y=[0,int(_v[1])],mode="lines+markers",name="Basis endpoint"))
        _fig.add_trace(go.Scatter(x=[0,1],y=[0,0],mode="lines",name="Original",line=dict(dash="dash")))
        _fig.update_xaxes(title="x projection",range=[-1.2,1.2]);_fig.update_yaxes(title="y projection",scaleanchor="x",range=[-1.2,1.2])
        mo.vstack([lh_plotly(_fig), mo.md(f"Basis endpoint: ({_v[0]}, {_v[1]}, {_v[2]})")])
        """, plot_check=_point(0,1,"y",0,1),
        coverage="3D transformation with an explicit planar projection and numeric alternative; not a WebGL/orbit-camera coverage claim.")


_family("B01", "How much does one new head move the posterior?", "Observe one additional head",
        ("Posterior mean: 0.500", "Posterior mean: 0.600"), ".js-plotly-plot .scatterlayer .js-line",
        """
        import math
        import plotly.graph_objects as go
        _a=2+int(change.value); _b=2
        _x=[k/20 for k in range(21)]
        _coeff=math.factorial(_a+_b-1)/(math.factorial(_a-1)*math.factorial(_b-1))
        _ys=[_coeff*t**(_a-1)*(1-t)**(_b-1) for t in _x]
        _fig=go.Figure(go.Scatter(x=_x,y=_ys,mode="lines",name="Posterior"))
        _fig.add_trace(go.Scatter(x=_x,y=[6*t*(1-t) for t in _x],mode="lines",name="Prior",line=dict(dash="dot")))
        _fig.update_xaxes(title="Heads probability",range=[0,1]); _fig.update_yaxes(title="Density",range=[0,2])
        mo.vstack([lh_plotly(_fig),mo.md(f"Posterior mean: {_a/(_a+_b):.3f}")])
        """,plot_check=_point(0,5,"y",1.125,.5625),
        coverage="Beta(2,2) conjugate update, fixed observation and analytic density at 0.25. No stochastic resampling or CI oracle.")


_family("N02", "How does revising a long-labelled measurement affect the table?",
        "Apply calibration correction to the final row",
        ("Corrected measurement: 107.125 mm", "Corrected measurement: 107.625 mm"),
        "table[data-calibration]",
        """
        _corr=.5 if change.value else 0.
        _labels=["North inlet reference","South inlet reference","Preliminary high-temperature return line",
                 "Measurement downstream from fine control valve","Low-temperature secondary return path",
                 "Duplicated station with independently labelled reference","North-east calibration reference",
                 "Post-calibration downstream confirmation measurement"]
        _values=[100+i+.125+(_corr if i==7 else 0) for i in range(8)]
        _rows="".join(f"<tr><th scope='row'>{name}</th><td>{v:.3f}</td></tr>" for name,v in zip(_labels,_values))
        _table=mo.Html(f"<table data-calibration><caption>Calibration measurements in millimetres</caption><thead><tr><th scope='col'>Measurement station</th><th scope='col'>Length (mm)</th></tr></thead><tbody>{_rows}</tbody></table>")
        mo.vstack([_table,mo.md(f"Corrected measurement: {_values[-1]:.3f} mm")])
        """, plot_check={"selector":"table[data-calibration] tbody tr:last-child td","initial":"107.125","changed":"107.625"},
        coverage="Semantic table with long actual labels and units; this English fixture alone does not prove multilingual parity.")
