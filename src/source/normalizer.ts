import { ASSEMBLER_PY } from "./assembler.ts";
import { BOARD_PY } from "./board.ts";
import { CODE_LAB_PY } from "./codelab.ts";
import { STEPS_PY } from "./steps.ts";

const helpers = {
  lh_dark: `    def lh_dark():
        import marimo as _mo
        return (_mo.query_params().get("theme") or _mo.app_meta().theme) == "dark"`,
  lh_palette: `    def lh_palette():
        return _lh_colors(lh_dark())`,
  lh_title: `    def lh_title(question, latex=""):
        """The lesson's question, then its formula with \\\\blue{...}, \\\\pink{...}, \\\\teal{...}, \\\\gold{...} matching the charts."""
        import marimo as mo
        parts = [mo.md("### " + question)]
        if latex:
            parts.append(mo.md("$$" + lh_tint(latex) + "$$"))
        return mo.vstack(parts, gap=0.3)`,
  lh_formula: `    def lh_formula(latex, _plain=(), **drag):
        """A formula whose \\\\tangle{name} numbers drag. Each name=(value, low, high, step[, color]). Numbers in _plain match nothing in the charts, so they stay neutral."""
        import marimo as mo
        from decimal import Decimal
        from wigglystuff import TangleLatex
        p = _lh_colors(lh_dark())
        specs = {}
        for name, (value, low, high, step, *hue) in drag.items():
            digits = max(0, -Decimal(str(step)).normalize().as_tuple().exponent)
            specs[name] = dict(value=value, min_value=low, max_value=high, step=step, digits=digits, pixels_per_step=3, color=p.get(hue[0], hue[0]) if hue and name not in _plain else p["fg"])
        return mo.ui.anywidget(TangleLatex(latex=lh_tint(latex), parameters=specs, theme="dark" if lh_dark() else "light"))`,
  lh_tint: `    def lh_tint(latex):
        p = _lh_colors(lh_dark())
        latex = latex.strip().strip("$").replace(chr(8) + "lue{", chr(92) + "blue{").replace(chr(9) + "eal{", chr(92) + "teal{")
        for name in ("blue", "pink", "teal", "gold", "purple", "orange", "lime"):
            latex = latex.replace(chr(92) + name + "{", chr(92) + "textcolor{" + p[name] + "}{")
        return latex`,
  lh_line: `    def lh_line(label, reference=False, *, color=None, engine="plotly", x=None, y=None):
        if (x is None) != (y is None) or (x is not None and engine != "plotly"):
            raise ValueError("Pass both x and y for a Plotly trace, or neither for styling")
        p = _lh_colors(lh_dark())
        color = p.get(color, color) if color else p["reference" if reference else "active"]
        if engine == "mpl":
            return dict(label=label, color=color, linestyle="--" if reference else "-")
        if engine == "altair":
            return dict(description=label, color=color, strokeDash=[6, 4] if reference else [1, 0])
        if engine == "plotly":
            style = dict(name=label, line=dict(color=color, dash="dash" if reference else "solid"))
            if x is None:
                return style
            from plotly.graph_objects import Scatter
            return Scatter(x=x, y=y, mode="lines", **style)
        raise ValueError("engine must be plotly, mpl or altair")`,
  lh_figure: `    def lh_figure(*traces, **layout):
        from plotly.graph_objects import Figure
        data = traces[0] if len(traces) == 1 and isinstance(traces[0], (list, tuple)) else traces
        return Figure(data=data, layout=layout)`,
  lh_plotly: `    def lh_plotly(fig, height=360, selectable=False, *, title=None, xaxis=None, yaxis=None):
        import marimo as mo
        import plotly.io as pio
        if isinstance(fig, (list, tuple)):
            from plotly.graph_objects import Figure
            fig = Figure(fig)
        if title is not None:
            fig.update_layout(title=title)
        for axis, spec in (("xaxis", xaxis), ("yaxis", yaxis)):
            if spec is None:
                continue
            if isinstance(spec, str):
                fig.update_layout(**{axis + "_title": spec})
            elif isinstance(spec, (tuple, list)) and len(spec) in (2, 3):
                options = {axis + "_range": [spec[-2], spec[-1]], axis + "_autorange": False}
                if len(spec) == 3 and spec[0]:
                    options[axis + "_title"] = spec[0]
                fig.update_layout(**options)
            else:
                raise ValueError(f"{axis} expects a label, (lo, hi), or (label, lo, hi)")
        layout = fig.layout
        def fill(obj, **defaults):
            obj.update({k:v for k,v in defaults.items() if getattr(obj,k) is None})
        solid = any("scene" in t for t in fig.data)
        if layout.template == pio.templates["plotly"]:
            dark = lh_dark()
            p = _lh_colors(dark)
            layout.template = "plotly_dark" if dark else "plotly_white"
            fill(layout, paper_bgcolor="rgba(0,0,0,0)", plot_bgcolor="rgba(0,0,0,0)", colorway=p["series"])
            if layout.legend.orientation == "h" and (layout.legend.y or 0) < 0:
                # A legend placed under the plot falls outside the bottom margin, so move it to the top.
                layout.legend.update(x=0, xanchor="left", y=1.02, yanchor="bottom")
            if not any(getattr(layout.legend,k) is not None for k in ("orientation","x","y","xanchor","yanchor")):
                fill(layout.legend, orientation="h", x=0, xanchor="left", y=1.02, yanchor="bottom")
            if layout.title.text:
                fill(layout.title, x=0, xanchor="left", y=0.98, yanchor="top", yref="container")
            fill(layout.font, family="system-ui, sans-serif", size=13, color=p["fg"])
            fill(layout.transition, duration=0)
            fill(layout.hoverlabel, bgcolor=p["deck"], bordercolor=p["outline"])
            fill(layout.hoverlabel.font, color=p["fg"])
            fill(layout, autosize=True, height=height)
            if layout.meta is None or isinstance(layout.meta, dict):
                meta = dict(layout.meta or {})
                meta.setdefault("lhAutoHeight", True)
                meta.setdefault("lhBaseHeight", layout.height or height)
                layout.meta = meta
            has_legend = layout.showlegend is not False and (len(fig.data) > 1 or any(getattr(t, "showlegend", None) is True for t in fig.data))
            if layout.margin.t is not None and layout.title.text and has_legend and layout.margin.t < 70:
                layout.margin.t = 72
            max_tick_lines = max((str(t).count("<br>") + 1 for ax in fig.select_xaxes()
                                  if ax.ticktext is not None for t in ax.ticktext), default=1)
            has_xtitle = any(bool(getattr(ax.title, "text", None)) for ax in fig.select_xaxes())
            min_b = 0 if solid else (58 + 24 * (max_tick_lines - 1) if max_tick_lines >= 2 else (52 if has_xtitle else 48))
            fill(layout.margin, l=0 if solid else 56, r=0 if solid else 18, t=72 if layout.title.text else (38 if layout.annotations or layout.showlegend is not False else 12), b=min_b)
            if (has_xtitle or max_tick_lines >= 2) and not solid:
                if layout.margin.b is None or layout.margin.b < min_b:
                    layout.margin.b = min_b
                if max_tick_lines >= 2:
                    need_standoff = 16 + 10 * (max_tick_lines - 1)
                    for ax in fig.select_xaxes():
                        if ax.title.standoff is None or ax.title.standoff < need_standoff:
                            ax.title.standoff = need_standoff
            for t in fig.data:
                if t.type in ("heatmap", "surface", "contour") and t.colorscale is None and t.coloraxis is None:
                    t.colorscale = p["heatmap"]
                if t.type == "surface" and t.z is not None:
                    import numpy as np
                    # Mesh lines and soft light make the shape readable without turning it.
                    fill(t.lighting, ambient=0.62, diffuse=0.75, specular=0.18, roughness=0.6, fresnel=0.1)
                    for name, size in zip("xy", np.shape(t.z)[::-1]):
                        side, values = getattr(t.contours, name), getattr(t, name)
                        low, high = (0, size - 1) if values is None else (float(np.nanmin(values)), float(np.nanmax(values)))
                        if side.show is None and high > low:
                            side.update(show=True, start=low, end=high, size=(high - low) / 14, color="#16323F" if lh_dark() else "#475569", width=1, highlight=False)
                if t.type == "bar" and t.orientation == "h" and t.textposition == "outside" and t.x is not None and isinstance(t.text, (tuple, list)):
                    # A long label past the end of a long bar would leave the chart. Continue it on the next line.
                    from textwrap import wrap
                    low, high = layout.xaxis.range or (0, max([float(v or 0) for v in t.x], default=0) * 1.15)
                    share = [(float(v or 0) - low) / ((high - low) or 1) for v in t.x]
                    if min(share, default=0) >= 0:
                        t.text = [text if "<" in str(text) else "<br>".join(wrap(str(text), max(10, int((1 - s) * 390 / 7)), break_long_words=False)) for s, text in zip(share, t.text)]
                if t.type == "scatter" and t.fill == "toself" and t.mode is None:
                    # Plotly puts dots on the corners of a short outline.
                    t.mode = "lines"
            heights = [v for t in fig.data if t.type == "surface" and t.z is not None for v in (float(np.nanmin(t.z)), float(np.nanmax(t.z)))]
            for t in fig.data if solid else ():
                if t.name is None and t.hovertemplate is None:
                    fill(t, hoverinfo="x+y+z")
                if t.type == "scatter3d" and heights and t.z is not None and "lines" in (t.mode or "lines") and t.customdata is None and t.hovertemplate is None:
                    # A curve drawn on a surface sinks into it. Lift it a hair, and report its true height.
                    t.update(customdata=[None if v is None else float(v) for v in t.z], z=[None if v is None else v + 0.015 * (max(heights) - min(heights)) for v in t.z],
                             hovertemplate="x: %{x:.3g}<br>y: %{y:.3g}<br>z: %{customdata:.3g}<extra>" + (t.name or "") + "</extra>")
            for scene in fig.select_scenes() if solid else ():
                fill(scene, dragmode="turntable")
                if scene.camera.eye.x is None:
                    # Off the diagonal, so a curve along x, y or a diagonal is never seen end on.
                    scene.camera.eye = dict(x=0.85, y=-1.86, z=1.0)
                if scene.camera.center.z is None:
                    scene.camera.center = dict(x=0, y=0, z=-0.3 if any(t.type == "surface" for t in fig.data) else -0.14)
                if scene.aspectmode is None and scene.aspectratio.x is None:
                    scene.aspectmode = "manual"
                    scene.aspectratio = dict(x=1.1, y=1.1, z=0.85) if any(t.type == "surface" for t in fig.data) else dict(x=0.88, y=0.88, z=0.88)
                for axis in (scene.xaxis, scene.yaxis, scene.zaxis):
                    # WebGL ignores the alpha in p["grid"], so these lines need a solid color.
                    fill(axis, backgroundcolor=p["deck"], gridcolor="#3B3F47" if lh_dark() else "#D4D4D8", zerolinecolor=p["outline"], showbackground=True, nticks=5)
                    fill(axis.tickfont, size=11)
                    fill(axis.title.font, size=13)
            axes = (*fig.select_xaxes(), *fig.select_yaxes())
            fixed_both = any(getattr(ax, "range", None) is not None for ax in fig.select_xaxes()) and any(getattr(ax, "range", None) is not None for ax in fig.select_yaxes())
            if fixed_both:
                fill(layout.margin, autoexpand=False)
            equal_aspect = any(getattr(ax, "scaleanchor", None) is not None for ax in axes)
            if equal_aspect and isinstance(layout.meta, dict) and layout.meta.get("lhAutoHeight") is not False:
                layout.meta["lhSquare"] = True
            if fixed_both and layout.margin.l and layout.margin.l < 66 and any(ax.title.text and (ax.ticksuffix or "%" in (ax.tickformat or "")) for ax in fig.select_yaxes()):
                layout.margin.l = 66  # "100%" is wider than a plain number and would touch the axis title.
            for axis in axes:
                fill(axis, automargin=not fixed_both, fixedrange=not selectable, gridcolor=p["grid"], zerolinecolor=p["grid"])
                if equal_aspect:
                    fill(axis, constrain="domain")
            if equal_aspect:
                for axis in fig.select_xaxes():
                    fill(axis, constraintoward="left")
        if selectable:
            layout.dragmode = "select"
        elif not solid:
            fill(layout, dragmode=False)
        return mo.ui.plotly(fig, config=dict(displayModeBar=False, responsive=True, scrollZoom="gl3d" if solid else False,
                                doubleClick="reset+autosize" if selectable else False))`,
  lh_mpl: `    def lh_mpl(figsize=(5.5, 3.6)):
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_agg import FigureCanvasAgg
        fig = Figure(figsize=figsize, dpi=135, layout="constrained")
        FigureCanvasAgg(fig)
        ax = fig.subplots()
        dark = lh_dark()
        p = _lh_colors(dark)
        fig.patch.set_alpha(0)
        ax.patch.set_alpha(0)
        ax.set_prop_cycle(color=p["series"])
        ax.tick_params(colors=p["axis"], labelsize=10)
        for label in (ax.xaxis.label, ax.yaxis.label, ax.title):
            label.set_color(p["fg"])
        for side in ("top", "right"):
            ax.spines[side].set_visible(False)
        for side in ("bottom", "left"):
            ax.spines[side].set_color(p["outline"])
        _orig_legend = ax.legend
        def _lh_legend(*args, **kwargs):
            kwargs.setdefault("frameon", False)
            kwargs.setdefault("fontsize", 8.5)
            kwargs.setdefault("markerscale", 0.72)
            kwargs.setdefault("facecolor", (0.11, 0.12, 0.15, 0.84) if dark else (0.99, 0.99, 0.98, 0.88))
            kwargs.setdefault("edgecolor", p["border"])
            kwargs.setdefault("labelcolor", p["fg"])
            return _orig_legend(*args, **kwargs)
        ax.legend = _lh_legend
        return fig, ax`,
  lh_altair: `    def lh_altair(chart):
        from altair import Undefined
        p = _lh_colors(lh_dark())
        defaults = dict(background="transparent", font="system-ui, sans-serif",
            axis=dict(labelColor=p["axis"], titleColor=p["fg"], labelFontSize=13,
                      tickColor=p["outline"], domainColor=p["outline"], gridColor=p["grid"]),
            legend=dict(orient="bottom", labelColor=p["axis"], titleColor=p["fg"], labelFontSize=13),
            title=dict(color=p["fg"]), view=dict(stroke=None), mark=dict(color=p["active"]),
            range=dict(category=p["series"]))
        for k,v in (chart.config.to_dict() if chart.config is not Undefined else {}).items():
            defaults[k] = {**defaults[k], **v} if isinstance(defaults.get(k),dict) and isinstance(v,dict) else v
        return chart.configure(**defaults)`,
  lh_metrics: `    def lh_metrics(*items):
        from html import escape
        import marimo as mo
        if len(items) == 1 and (not isinstance(items[0], tuple) or not items[0] or isinstance(items[0][0], tuple)):
            items = items[0]
        swatches = {"blue": "light-dark(#1D4ED8,#60A5FA)", "pink": "light-dark(#BE185D,#F472B6)", "teal": "light-dark(#0F766E,#2DD4BF)", "gold": "light-dark(#854D0E,#FBBF24)", "purple": "light-dark(#7E22CE,#C084FC)", "orange": "light-dark(#C2410C,#FB923C)", "lime": "light-dark(#3F6212,#A3E635)"}
        rows = []
        for item in items:
            raw = list(item)
            color = raw.pop() if len(raw) >= 5 and isinstance(raw[-1], str) and raw[-1] in swatches else None
            if isinstance(raw[1], float):
                raw[1] = f"{raw[1]:.2f}"
            label, value, *details = (escape(str(field)) for field in raw)
            dot = f'<span aria-hidden="true" style="display:inline-block;width:0.45rem;height:0.45rem;border-radius:50%;background:{swatches[color]};margin-inline-end:0.35rem;vertical-align:middle"></span>' if color else ""
            unit = f' <span style="font-size:0.85rem;font-weight:400;opacity:0.72">{details[0]}</span>' if details and details[0] else ""
            note = f'<span style="display:block;font-size:0.78rem;font-weight:400;opacity:0.70;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="{details[1]}">{details[1]}</span>' if len(details) > 1 and details[1] else ""
            rows.append(
                '<div style="min-width:0;overflow-wrap:anywhere">'
                f'<dt style="font-size:0.78rem;opacity:0.76;font-weight:500">{dot}{label}</dt>'
                '<dd style="margin:0;font-size:1.25rem;font-weight:600;font-variant-numeric:tabular-nums">'
                f'{value}{unit}{note}</dd></div>')
        # Four readings sit in one row or two by two, three in one row or stacked: never a lone leftover.
        column = {4: "clamp(25% - 1rem, (36rem - 100%) * 999, 50% - 0.7rem)", 3: "clamp(33% - 1rem, (24rem - 100%) * 999, 100%)"}.get(len(rows), "min(100%, 9.5rem)")
        return mo.Html(
            f'<dl style="display:grid;grid-template-columns:repeat(auto-fit,minmax({column}, 1fr));'
            'gap:0.75rem 1.25rem;margin:0;padding-top:0.75rem;'
            'border-top:1px solid color-mix(in srgb, currentColor 16%, transparent)">'
            + "".join(rows) + "</dl>")`,
  lh_table: `    def lh_table(data, **options):
        import marimo as mo
        defaults = dict(show_data_types=False, show_download=False, show_search=False,
                        show_column_summaries=False, selection=None)
        if "pagination" not in options:
            try:
                if isinstance(data, dict):
                    rows = next((len(v) for v in data.values() if not isinstance(v, (str, bytes))), 0)
                else:
                    rows = len(data)
                if rows <= 12:
                    defaults["pagination"] = False
            except TypeError:
                pass
        return mo.ui.table(data, **(defaults | options))`,
  lh_pane: `    def lh_pane(el, side="left", *, width=None):
        import marimo as mo
        if side not in ("left", "right"):
            raise ValueError("side must be 'left' or 'right'")
        limit = f"width:{width};max-width:100%;" if width else ""
        return mo.Html(f'<div data-lh-pane="{side}" style="min-width:0;max-width:100%;{limit}">{mo.as_html(el).text}</div>')`,
  lh_compare: `    def lh_compare(before, after, *, before_label="Original", after_label="After", value=50.0):
        import base64, io, anywidget, marimo as mo, numpy as np, traitlets
        from PIL import Image
        def _uri(arr):
            buf = io.BytesIO()
            Image.fromarray(np.asarray(arr, dtype=np.uint8)).save(buf, format="PNG", compress_level=1)
            return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        b_arr = np.asarray(before, dtype=np.uint8)
        h, w = int(b_arr.shape[0]), int(b_arr.shape[1])
        class _LHCompare(anywidget.AnyWidget):
            before_src = traitlets.Unicode("").tag(sync=True)
            after_src = traitlets.Unicode("").tag(sync=True)
            before_label = traitlets.Unicode("Original").tag(sync=True)
            after_label = traitlets.Unicode("After").tag(sync=True)
            aspect = traitlets.Unicode("3 / 2").tag(sync=True)
            position = traitlets.Float(50.0).tag(sync=True)
            def set_after(self, img, label=None):
                self.after_src = _uri(img)
                if label is not None:
                    self.after_label = str(label)
            _esm = (
                'export function render({ model, el }) {'
                'const box = document.createElement("div"); box.className = "lh-smooth-compare";'
                'box.style.cssText = "position:relative;width:100%;max-height:min(var(--lh-board-height,440px),540px);aspect-ratio:" + (model.get("aspect") || "3 / 2") + ";margin-inline:auto;overflow:hidden;border-radius:6px;user-select:none;touch-action:none;background:#0f172a;";'
                'const afterImg = document.createElement("img"), beforeImg = document.createElement("img");'
                'for (const img of [afterImg, beforeImg]) { img.draggable = false; img.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;"; }'
                'const line = document.createElement("div"); line.style.cssText = "position:absolute;top:0;bottom:0;width:2px;background:rgba(255,255,255,0.88);pointer-events:none;transform:translateX(-1px);";'
                'const knob = document.createElement("div"); knob.textContent = "‹ ›"; knob.style.cssText = "position:absolute;top:50%;transform:translate(-50%,-50%);padding:3px 7px;border-radius:999px;background:rgba(15,23,42,0.82);color:#f8fafc;border:1px solid rgba(255,255,255,0.5);font:600 12px/1 system-ui,sans-serif;pointer-events:none;";'
                'const tagCss = "position:absolute;bottom:8px;padding:2px 7px;border-radius:4px;background:rgba(15,23,42,0.72);color:#f1f5f9;font:500 11px/1.3 system-ui,sans-serif;pointer-events:none;";'
                'const lTag = document.createElement("span"), rTag = document.createElement("span");'
                'lTag.style.cssText = tagCss + "left:8px;"; rTag.style.cssText = tagCss + "right:8px;";'
                'const slider = document.createElement("input"); slider.type = "range"; slider.min = "0"; slider.max = "100"; slider.step = "0.5";'
                'slider.setAttribute("aria-label", "Before and after comparison position");'
                'slider.style.cssText = "position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize;";'
                'let pos = Number(model.get("position") ?? 50);'
                'const applyPos = v => { pos = Math.max(0, Math.min(100, Number(v))); beforeImg.style.clipPath = "inset(0 " + (100 - pos) + "% 0 0)"; line.style.left = pos + "%"; knob.style.left = pos + "%"; slider.value = String(pos); };'
                'slider.addEventListener("input", () => applyPos(slider.value));'
                'slider.addEventListener("change", () => { model.set("position", pos); model.save_changes(); });'
                'box.append(afterImg, beforeImg, line, knob, lTag, rTag, slider); el.replaceChildren(box);'
                'beforeImg.src = model.get("before_src") || ""; afterImg.src = model.get("after_src") || "";'
                'lTag.textContent = model.get("before_label") || "Original"; rTag.textContent = model.get("after_label") || "After"; applyPos(pos);'
                'let seq = 0;'
                'const onAfter = () => { const next = model.get("after_src"); if (!next) return; const id = ++seq; const p = new Image(); p.src = next; (p.decode ? p.decode() : Promise.resolve()).catch(() => {}).then(() => { if (id === seq) afterImg.src = next; }); };'
                'const onLabel = () => { rTag.textContent = model.get("after_label") || "After"; };'
                'model.on("change:after_src", onAfter); model.on("change:after_label", onLabel);'
                'return () => { model.off("change:after_src", onAfter); model.off("change:after_label", onLabel); }; }'
            )
        return mo.ui.anywidget(_LHCompare(before_src=_uri(b_arr), after_src=_uri(after), before_label=str(before_label), after_label=str(after_label), aspect=f"{w} / {h}", position=float(value)))`,
  lh_board: BOARD_PY,
  lh_code_lab: CODE_LAB_PY,
  lh_lenses: `    def lh_lenses(views, *, value=None, lazy=False, label="", _state={}, _refs={}):
        import marimo as mo
        mapping = views if isinstance(views, dict) else dict(views)
        key = (str(label or ""), tuple(mapping.keys()))
        saved = _state.get(key)
        active = saved if saved in mapping else (value if value in mapping else None)
        tabs = mo.ui.tabs(mapping, value=active, lazy=lazy, label=label, on_change=lambda v, _k=key: _state.__setitem__(_k, v))
        _refs[key] = tabs
        return tabs`,
  lh_steps: STEPS_PY,
  lh_scatter_xy: `    def lh_scatter_xy(w):
        import numpy as np
        if not w.data:
            return np.empty((0, 2), float)
        return np.asarray([[p["x"], p["y"]] for p in w.data], dtype=float)`,
  lh_graph_from: `    def lh_graph_from(w):
        import networkx as nx
        graph = nx.DiGraph() if getattr(w, "directed", True) else nx.Graph()
        graph.add_nodes_from(w.names)
        graph.add_edges_from((e["source"], e["target"]) for e in w.links)
        return graph`,
};

// Generated color function must be public: marimo live kernels isolate underscore-prefixed cell globals.
const colors = `    def _lh_colors(dark):
        row = ("#141414 #222428 #F1F5F9 #B4BAC4 #94A3B8 #60A5FA #F472B6 #2DD4BF #C084FC #FBBF24 #FB923C #A3E635" if dark else
               "#FCFCFA #F1F2F3 #18181B #52525B #626A73 #1D4ED8 #BE185D #0F766E #7E22CE #854D0E #C2410C #3F6212")
        stage, deck, fg, axis, outline, blue, amber, green, purple, coral, orange, lime = row.split()
        mb, ma, mg = ("#93C5FD", "#F9A8D4", "#5EEAD4") if dark else (blue, amber, green)
        grid = "rgba(255,255,255,0.08)" if dark else "rgba(15,23,42,0.08)"
        heat = [[0,"#151822"],[0.32,"#1e3a5f"],[0.68,"#2dd4bf"],[1,"#fbbf24"]] if dark else "Cividis"
        return dict(stage=stage, deck=deck, fg=fg, axis=axis, outline=outline, grid=grid, heatmap=heat,
                    muted=axis, fg_muted=axis, subtle=axis, surface=stage, red="#FCA5A5" if dark else "#B91C1C",
                    text=fg, bg=stage, primary=blue, secondary=orange, accent=amber, gray=axis, grey=axis,
                    active=blue, reference=amber, series=[blue,amber,green,coral,purple,orange,lime], scalar="cividis",
                    blue=blue, pink=amber, teal=green, gold=coral, purple=purple, orange=orange, lime=lime, amber=amber, green=green, coral=coral,
                    text_blue=blue, text_amber=amber, text_green=green,
                    math_blue=mb, math_amber=ma, math_green=mg)`;

// Embedded in the existing Python process. Only parse/symtable/tokenize; never execute the input.
// Keep bytes outside insertions, including comments, annotations, Unicode and string quote choices.
export const NORMALIZER_PY = String.raw`${ASSEMBLER_PY}
import ast as _lh_ast
import bisect as _lh_bisect
import io as _lh_io
import json as _lh_json
import symtable as _lh_symtable
import tokenize as _lh_tok
_lh_defs = _lh_json.loads(${JSON.stringify(JSON.stringify(helpers))})

def _lh_attr(n, obj, attr):
    return (isinstance(n, _lh_ast.Attribute) and n.attr == attr
            and isinstance(n.value, _lh_ast.Name) and n.value.id == obj)

def _lh_guard(n):
    ast = _lh_ast
    if not isinstance(n, ast.If):
        return False
    t = n.test
    if not (isinstance(t, ast.Compare) and len(t.ops) == 1 and isinstance(t.ops[0], ast.Eq)):
        return False
    terms = (t.left, t.comparators[0])
    return (any(isinstance(x, ast.Name) and x.id == "__name__" for x in terms)
            and any(isinstance(x, ast.Constant) and x.value == "__main__" for x in terms)
            and any(isinstance(s, ast.Expr) and isinstance(s.value, ast.Call)
                    and _lh_attr(s.value.func, "app", "run") for s in n.body))

def _lh_cell(n):
    ast = _lh_ast
    return isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and any(
        _lh_attr(d.func if isinstance(d, ast.Call) else d, "app", "cell") for d in n.decorator_list)

def _lh_app(n, modules, constructors):
    ast = _lh_ast
    if not (isinstance(n, (ast.Assign, ast.AnnAssign)) and isinstance(n.value, ast.Call)
            and any(isinstance(t, ast.Name) and t.id == "app"
                    for t in (n.targets if isinstance(n, ast.Assign) else [n.target]))):
        return False
    fn = n.value.func
    return ((isinstance(fn, ast.Name) and fn.id in constructors) or
            (isinstance(fn, ast.Attribute) and fn.attr == "App" and
             isinstance(fn.value, ast.Name) and fn.value.id in modules))

def _lh_apps(tree):
    ast = _lh_ast
    modules, constructors, apps = {"marimo"}, set(), []
    for n in tree.body:
        if isinstance(n, ast.Import):
            modules.update(a.asname or a.name for a in n.names if a.name == "marimo")
        elif isinstance(n, ast.ImportFrom) and n.level == 0 and n.module == "marimo":
            constructors.update(a.asname or a.name for a in n.names if a.name == "App")
        elif _lh_app(n, modules, constructors):
            apps.append(n)
    return apps

def _lh_signature(cell, toks, starts, lines):
    i = _lh_bisect.bisect_left(starts, (cell.lineno, 0))
    while toks[i].string != "(":
        i += 1
    first, depth, last, kw = toks[i], 1, None, None
    ka = cell.args.kwarg
    if ka:
        # AST columns are bytes; tokenize columns are characters. Match the NAME's precise
        # location (an annotation/default may itself contain an identical **name expression).
        col = len(lines[ka.lineno - 1].encode("utf-8")[:ka.col_offset].decode("utf-8"))
        at = _lh_bisect.bisect_left(starts, (ka.lineno, col))
        prev = at - 1
        while prev >= 0 and toks[prev].type in (_lh_tok.NL, _lh_tok.COMMENT):
            prev -= 1
        if prev >= 0 and toks[prev].string == "**":
            kw = toks[prev]
    for j in range(i + 1, len(toks)):
        t = toks[j]
        if t.type in (_lh_tok.COMMENT, _lh_tok.NL, _lh_tok.NEWLINE, _lh_tok.INDENT, _lh_tok.DEDENT):
            continue
        if t.type == _lh_tok.OP:
            if t.string in ("(", "[", "{"):
                depth += 1
            if t.string in (")", "]", "}"):
                depth -= 1
                if not depth:
                    return first, last, kw
        last = t
    raise ValueError("Cannot locate cell signature")

def _lh_expand(code, notices):
    ast = _lh_ast
    try:
        tree = ast.parse(code)
        symbols = _lh_symtable.symtable(code, "<visualizer>", "exec")
    except (SyntaxError, ValueError):
        return code
    cells = [n for n in tree.body if _lh_cell(n)]
    apps = _lh_apps(tree)
    if not apps and any(s.get_name() == "app" and (s.is_assigned() or s.is_imported()) for s in symbols.get_symbols()):
        return code  # Unknown factory/conditional/dynamic binding; never overwrite the user's app.
    if not cells and not apps or len(apps) > 1:
        return code
    lines = code.split("\n")
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line) + 1)
    def pos(pair):
        return offsets[pair[0] - 1] + pair[1]
    def line_start(node):
        return offsets[min([node.lineno] + [d.lineno for d in getattr(node, "decorator_list", [])]) - 1]
    anchor = line_start(cells[0] if not apps else apps[0])
    imports = [n for n in tree.body if isinstance(n, ast.Import) and line_start(n) < anchor
               and any(a.name == "marimo" and a.asname in (None, "marimo") for a in n.names)]
    # An existing aliased constructor already has its own import. Prepend marimo only
    # for a new header, or for bare marimo.App with no preceding import.
    implicit = not apps or _lh_attr(apps[0].value.func, "marimo", "App")
    head = "import marimo\n\n" if implicit and not imports else ""
    if not apps:
        head += '__generated_with = "0.25.2"\napp = marimo.App(width="full")\n\n\n'
    edits = []
    if head:
        notices.append("added_header")
        edits.append((anchor, head))
    if "lh_" in code and cells:
        tables = {(t.get_lineno(), t.get_name()): t for t in symbols.get_children()}
        defined, used = set(), set()
        toks = starts = None
        for cell in cells:
            st = tables.get((cell.lineno, cell.name))
            if st is None:
                raise ValueError("Cannot normalize a cell with unsupported type-parameter scope")
            entries = {s.get_name(): s for s in st.get_symbols()}
            nested, stack = set(), [st]
            while stack:
                tab = stack.pop()
                for s in tab.get_symbols():
                    name = s.get_name()
                    if name in _lh_defs and s.is_referenced() and s.is_global():
                        if s.is_declared_global():
                            raise ValueError("An explicit global helper reference cannot be normalized")
                        nested.add(name)
                stack.extend(tab.get_children())
            missing = []
            for name in _lh_defs:
                s = entries.get(name)
                if s and s.is_parameter():
                    used.add(name)
                elif s and s.is_local():
                    defined.add(name)
                elif name in nested:
                    used.add(name)
                    missing.append(name)
            if not missing:
                continue
            if toks is None:
                toks = list(_lh_tok.generate_tokens(_lh_io.StringIO(code).readline))
                starts = [t.start for t in toks]
            first, last, kw = _lh_signature(cell, toks, starts, lines)
            addition = ", ".join(missing)
            a = cell.args
            star = (bool(a.defaults) or bool(a.posonlyargs) or bool(a.kwarg)) and not (a.vararg or a.kwonlyargs)
            if a.kwarg and kw is None:
                raise ValueError("Cannot locate variadic keyword parameter")
            if kw:
                edits.append((pos(kw.start), ("*, " if star else "") + addition + ", "))
            else:
                at = pos((last or first).end)
                prefix = "" if not last else (" " if last.string == "," else ", ")
                edits.append((at, prefix + ("*, " if star else "") + addition))
        defined.update(s.get_name() for s in symbols.get_symbols() if s.is_assigned() or s.is_imported())
        if (used - defined) & {"lh_title", "lh_formula"}:
            used.add("lh_tint")
        themed = bool((used - defined) & {"lh_palette", "lh_tint", "lh_line", "lh_plotly", "lh_mpl", "lh_altair"})
        if themed:
            used.add("lh_dark")
        inject = [n for n in _lh_defs if n in used - defined]
        if inject:
            args = "lh_dark" if themed and "lh_dark" in defined else ""
            defs = [_lh_defs[n] for n in inject]
            if themed:
                # Do not overwrite a notebook symbol; even a nested author function can reference it.
                from unicodedata import normalize
                taken = {normalize("NFKC", t.string) for t in (toks or _lh_tok.generate_tokens(_lh_io.StringIO(code).readline)) if t.type == _lh_tok.NAME}
                key, i = "lh_chart_colors", 0
                while key in taken:
                    i += 1
                    key = "lh_chart_colors" + str(i)
                defs = [s.replace("_lh_colors", key) for s in [*defs, ${JSON.stringify(colors)}]]
                inject.append(key)
            exported = "(" + inject[0] + ",)" if len(inject) == 1 else ", ".join(inject)
            block = "\n\n\n@app.cell\ndef _(" + args + "):\n" + "\n\n".join(defs)
            block += "\n\n    return " + exported + "\n"
            at = anchor if not apps else offsets[apps[0].end_lineno - 1] + len(lines[apps[0].end_lineno - 1])
            edits.append((at, block))
    if not any(_lh_guard(s) or (isinstance(s, ast.Expr) and isinstance(s.value, ast.Call)
                               and _lh_attr(s.value.func, "app", "run")) for s in tree.body):
        edits.append((len(code), '\n\nif __name__ == "__main__":\n    app.run()\n'))
        notices.append("added_run_guard")
    chunks, old = [], 0
    for at, text in sorted(edits, key=lambda e: e[0]):
        chunks.extend((code[old:at], text))
        old = at
    return "".join(chunks) + code[old:]

def normalize_source(raw):
    if len(raw.encode("utf-8")) > 200000:
        raise ValueError("Notebook exceeds 200000 bytes")
    code = raw.removeprefix("\ufeff").replace("\r\n", "\n")
    fence, notices = chr(96) * 3, []
    trimmed = code.strip()
    if trimmed.startswith(fence):
        parts = trimmed.split("\n")
        if (len(parts) < 2 or parts[0].rstrip(" \t").lower() not in (fence, fence + "py", fence + "python")
                or parts[-1] != fence or any(p.lstrip().startswith(fence) for p in parts[1:-1])):
            return code, notices
        code = "\n".join(parts[1:-1])
        notices.append("stripped_fence")
    code = _lh_assemble(code, notices)
    code = _lh_expand(code, notices)
    if len(code.encode("utf-8")) > 200000:
        raise ValueError("Normalized notebook exceeds 200000 bytes")
    return code, notices
`;

function dedent4(src: string): string {
  return src.split("\n").map(line => (line.startsWith("    ") ? line.slice(4) : line)).join("\n");
}

/** Shared local runtime module so stored notebooks import helpers once instead of duplicating 20KB each. */
export const RUNTIME_HELPERS_PY = [
  "# LearnHarness shared runtime helpers (exported notebooks inline these automatically).",
  dedent4(colors),
  ...Object.values(helpers).map(dedent4),
].join("\n\n") + "\n";

const helperNames = new Set(Object.keys(helpers));
const inlineCellRe = /^@app\.cell\r?\ndef _\(\):\r?\n    def lh_[\s\S]*?\r?\n    return \(?((?:lh_\w+(?:, |,)?)+)\)?\r?\n/m;
const compactCellRe = /^@app\.cell\r?\ndef _\(\):\r?\n    from _lh_runtime_helpers import ([^\r\n]+)\r?\n    return \(?((?:lh_\w+(?:, |,)?)+)\)?\r?\n/m;

/** Replace an unmodified plugin helper cell with a 3-line import for fast, tiny local storage. */
export function compactStoredHelpers(code: string): string {
  return code.replace(inlineCellRe, (match, rawNames: string) => {
    const names = rawNames.split(",").map(s => s.trim()).filter(Boolean);
    if (!names.length) return match;
    const imports: string[] = [];
    for (const name of names) {
      if (helperNames.has(name)) imports.push(name);
      else if (/^lh_chart_colors\d*$/.test(name)) imports.push(`_lh_colors as ${name}`);
      else return match;
    }
    const exported = names.length === 1 ? `(${names[0]},)` : names.join(", ");
    return `@app.cell\ndef _():\n    from _lh_runtime_helpers import ${imports.join(", ")}\n    return ${exported}\n`;
  });
}

/** Expand a compact stored helper cell back into 100% standalone inline definitions for export/editing. */
export function expandStoredHelpers(code: string): string {
  return code.replace(compactCellRe, (match, rawImports: string, rawNames: string) => {
    const names = rawNames.split(",").map(s => s.trim()).filter(Boolean);
    if (!names.length) return match;
    let colorKey = "lh_chart_colors";
    for (const item of rawImports.split(",")) {
      const m = /^_lh_colors\s+as\s+(lh_chart_colors\d*)$/.exec(item.trim());
      if (m) colorKey = m[1]!;
    }
    const defs: string[] = [];
    for (const name of names) {
      if (Object.hasOwn(helpers, name)) {
        defs.push(helpers[name as keyof typeof helpers].replaceAll("_lh_colors", colorKey));
      } else if (name === colorKey) {
        defs.push(colors.replaceAll("_lh_colors", colorKey));
      } else {
        return match;
      }
    }
    const exported = names.length === 1 ? `(${names[0]},)` : names.join(", ");
    return `@app.cell\ndef _():\n${defs.join("\n\n")}\n\n    return ${exported}\n`;
  });
}
