# NORMALIZE this .py fixture before executing it with public notebook dependencies.
@app.cell
def _():
    def lh_dark():
        return True  # replaced in test for both theme states
    return (lh_dark,)


@app.cell
def _():
    import altair as alt
    import marimo as mo
    import matplotlib as mpl
    import pandas as pd
    import plotly.graph_objects as go
    import plotly.io as pio
    return alt, go, mo, mpl, pd, pio


@app.cell
def _(alt, go, mo, mpl, pd, pio):
    from math import log10 as _log10
    _p = lh_palette()
    _pair = [lh_line("Trial"), lh_line("Baseline", True)]
    assert [s["name"] for s in _pair] == ["Trial", "Baseline"]
    assert [_["line"]["dash"] for _ in _pair] == ["solid", "dash"]
    assert [s["line"]["color"] for s in _pair] == [_p["active"], _p["reference"]]
    _fig = go.Figure([go.Scatter(x=[1,2], y=[-1,2], **s) for s in _pair])
    _fig.update_layout(font=dict(family="serif"), margin=dict(l=41), height=233)
    _fig.update_xaxes(type="log", range=[0,1], tickfont=dict(size=19))
    _fig.data[0].line.color = "purple"
    _fig.add_annotation(x=_log10(2), y=2, text="Peak: 2 units", showarrow=False)
    _widget = lh_plotly(_fig)
    assert _fig.layout.colorway == tuple(_p["series"])
    assert _fig.layout.font.family == "serif" and _fig.layout.font.color == _p["fg"]
    assert _fig.layout.xaxis.type == "log" and _fig.layout.xaxis.range == (0,1)
    assert _fig.layout.margin.l == 41 and _fig.layout.height == 233
    assert _fig.data[0].line.color == "purple" and _fig.layout.xaxis.tickfont.size == 19
    assert _fig.layout.annotations[0].text == "Peak: 2 units" and _fig.layout.annotations[0].x == _log10(2)
    assert _fig.layout.legend.orientation == "h" and _fig.layout.legend.y < 0
    assert lh_line("Position", color="pink")["line"]["color"] == _p["pink"]
    assert lh_line("Position", color="#123456")["line"]["color"] == "#123456"
    _below = go.Figure(layout=dict(legend=dict(orientation="h", y=-0.22)))
    lh_plotly(_below)
    assert _below.layout.legend.y > 1 and _below.layout.legend.yanchor == "bottom"
    _anchored = go.Figure(layout=dict(legend=dict(orientation="v", x=1.1)))
    lh_plotly(_anchored)
    assert _anchored.layout.legend.orientation == "v" and _anchored.layout.legend.x == 1.1
    _custom = go.Figure(layout=dict(template="ggplot2",legend=dict(font=dict(color="red"))))
    lh_plotly(_custom)
    assert _custom.layout.template == pio.templates["ggplot2"] and _custom.layout.legend.font.color == "red"

    # Plotly exposes template defaults separately, not as direct properties on fig.layout.
    _template = go.layout.Template(layout=dict(height=501, margin=dict(l=112),
                                   xaxis=dict(automargin=False, fixedrange=False, range=[0,2])))
    _inherited = go.Figure(layout=dict(template=_template))
    lh_plotly(_inherited)
    assert _inherited.layout.template == _template
    assert _inherited.layout.height is None and _inherited.layout.margin.l is None
    assert _inherited.layout.xaxis.automargin is None and _inherited.layout.xaxis.fixedrange is None
    assert _inherited.layout.xaxis.range is None and _inherited.layout.dragmode is False

    _cycle = mpl.rcParams["axes.prop_cycle"]
    _mf, _ax = lh_mpl()
    _ml = _ax.plot([1,2], [1,2], **lh_line("Baseline", True, engine="mpl"))[0]
    _ax.plot([1,2], [1,3], color="red")
    _ax.annotate("Peak: 2 units", (2,2))
    assert _ml.get_label() == "Baseline" and _ml.get_linestyle() == "--"
    assert _ml.get_color() == _p["reference"] and _ax.lines[1].get_color() == "red"
    assert _ax.texts[0].get_text() == "Peak: 2 units" and _ax.texts[0].xy == (2,2)
    assert mpl.rcParams["axes.prop_cycle"] == _cycle and _mf.dpi == 135

    _data = alt.InlineData(values=[dict(x=1,y=2),dict(x=2,y=-1)])
    _base = alt.Chart(_data).encode(x="x:Q",y="y:Q")
    _brush = alt.selection_interval(name="area")
    _chart = (_base.mark_line(**lh_line("Trial",engine="altair")).add_params(_brush)
              + _base.mark_line(**lh_line("Baseline",True,engine="altair")))
    _chart = _chart.configure_axis(labelFontSize=17).configure_legend(labelColor="purple")
    _before = _chart.to_dict()
    _themed = lh_altair(_chart)
    _spec = _themed.to_dict()
    assert _chart.to_dict() == _before
    assert _spec["config"]["legend"]["orient"] == "bottom"
    assert lh_altair(_chart.configure_legend(orient="right")).to_dict()["config"]["legend"]["orient"] == "right"
    assert _spec["config"]["axis"]["labelFontSize"] == 17
    assert _spec["config"]["axis"]["labelColor"] == _p["axis"]
    assert _spec["config"]["legend"]["labelColor"] == "purple"
    assert _spec["layer"][0]["mark"]["strokeDash"] != _spec["layer"][1]["mark"]["strokeDash"]
    assert _spec["layer"][0]["mark"]["description"] == "Trial"
    assert _spec["params"] == _before["params"]

    # Public HTML payload confirms real marimo option plumbing; browser receipt separately checks visibility.
    from html.parser import HTMLParser as _Parser
    class _Attrs(_Parser):
        def handle_starttag(self, tag, attrs):
            if tag == "marimo-table":
                self.table = dict(attrs)
    _df = pd.DataFrame({"Mass (g)":[12,25]}, index=pd.Index(["A","B"], name="Specimen"))
    _rows = lh_table(_df)
    _parser = _Attrs()
    _parser.feed(_rows.text)
    for _prop in ("show-data-types","show-download","show-search","show-column-summaries"):
        assert _parser.table["data-"+_prop] == "false"
    assert _rows.data.index.equals(_df.index) and _rows.data.shape == (2,1)
    _parser.feed(lh_table(_df,show_search=True,show_data_types=True,selection="single").text)
    assert _parser.table["data-show-data-types"] == "true" and _parser.table["data-show-search"] == "true"
    assert "single" in _parser.table["data-selection"]
    assert "Specimen" in _parser.table["data-row-headers"]
    return
