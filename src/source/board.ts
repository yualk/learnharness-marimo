// lh_board: draggable points and boxes over a heat map and paths. Python answers each drag.
const BOARD_ESM = `
export function render({ model, el }) {
  const NS = "http://www.w3.org/2000/svg", make = (name, attrs, parent) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); parent?.append(n); return n; };
  const v = model.get("view"), [x0, x1] = v.xlim, [y0, y1] = v.ylim, S = 600 / Math.max(x1 - x0, y1 - y0), W = (x1 - x0) * S, H = (y1 - y0) * S;
  const X = x => (x - x0) * S, Y = y => (y1 - y) * S, fit = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
  const snap = value => v.snap ? Math.round(value / v.snap) * v.snap : Math.round(value * 1000) / 1000;
  const box = document.createElement("div");
  box.className = "lh-board";
  box.style.cssText = "width:100%;max-width:min(100%, calc(var(--lh-board-height, 560px) * " + W / H + "));margin-inline:auto";
  const svg = make("svg", { viewBox: "0 0 " + W + " " + H, role: "group", "aria-label": v.label });
  svg.style.cssText = "display:block;width:100%;height:auto;touch-action:none;user-select:none;border-radius:6px;background:color-mix(in srgb, currentColor 5%, transparent)";
  const heat = make("image", { width: W, height: H, preserveAspectRatio: "none", style: "image-rendering:pixelated" }, svg);
  const paths = make("g", { "pointer-events": "none" }, svg), blocks = make("g", {}, svg), pins = make("g", {}, svg);
  box.append(svg);
  el.replaceChildren(box);
  let points = structuredClone(model.get("points")), boxes = structuredClone(model.get("boxes")), timer, active;
  const send = () => { clearTimeout(timer); timer = undefined; model.set("points", structuredClone(points)); model.set("boxes", structuredClone(boxes)); model.save_changes(); };
  const later = () => { timer ??= setTimeout(send, 60); };
  const layers = () => {
    const { heat: src = "", lines = [] } = model.get("layers") || {};
    if (heat.getAttribute("href") !== src) heat.setAttribute("href", src);
    paths.replaceChildren(...lines.map(l => {
      if (l.dots) { const g = make("g", { fill: l.color }); l.x.forEach((x, i) => make("circle", { cx: X(x), cy: Y(l.y[i]), r: l.width / 2 }, g)); return g; }
      const p = make("polyline", { points: l.x.map((x, i) => X(x) + "," + Y(l.y[i])).join(" "), fill: "none", stroke: l.color, "stroke-width": l.width * 1.4, "stroke-linejoin": "round", "stroke-linecap": "round" });
      if (l.dash) p.setAttribute("stroke-dasharray", "2 9");
      return p;
    }));
  };
  const place = () => {
    for (const n of pins.children) {
      const [x, y] = points[n.dataset.key];
      n.setAttribute("transform", "translate(" + X(x) + " " + Y(y) + ")");
      n.setAttribute("aria-label", n.dataset.key + " at " + x + ", " + y);
    }
    [...blocks.children].forEach((n, i) => {
      const [l, r, b, t] = boxes[i];
      for (const [k, a] of Object.entries({ x: X(l), y: Y(t), width: (r - l) * S, height: (t - b) * S })) n.setAttribute(k, a);
      n.setAttribute("aria-label", "Obstacle " + (i + 1) + " at " + l + ", " + b);
    });
  };
  const at = e => { const r = svg.getBoundingClientRect(); return [x0 + (e.clientX - r.left) / r.width * (x1 - x0), y1 - (e.clientY - r.top) / r.height * (y1 - y0)]; };
  const origin = item => item.key !== undefined ? points[item.key] : [boxes[item.index][0], boxes[item.index][2]];
  const move = (item, x, y) => {
    if (item.key !== undefined) points[item.key] = [snap(fit(x, v.reach[0], v.reach[1])), snap(fit(y, v.reach[2], v.reach[3]))];
    else {
      const [l, r, b, t] = boxes[item.index], w = r - l, h = t - b;
      const left = fit(l + snap(x - l), x0, x1 - w), low = fit(b + snap(y - b), y0, y1 - h);
      boxes[item.index] = [left, left + w, low, low + h];
    }
    place();
    later();
  };
  const grab = (node, item) => {
    node.style.cssText = "cursor:grab;outline-offset:3px";
    node.setAttribute("tabindex", "0");
    node.setAttribute("role", "button");
    node.addEventListener("pointerdown", e => {
      if (e.button) return;
      e.preventDefault();
      node.focus({ preventScroll: true });
      node.setPointerCapture(e.pointerId);
      const [x, y] = at(e), o = origin(item);
      active = [node, x - o[0], y - o[1]];
      node.style.cursor = "grabbing";
    });
    node.addEventListener("pointermove", e => { if (active?.[0] !== node) return; const [x, y] = at(e); move(item, x - active[1], y - active[2]); });
    const drop = () => { if (active?.[0] !== node) return; active = undefined; node.style.cursor = "grab"; send(); };
    node.addEventListener("pointerup", drop);
    node.addEventListener("pointercancel", drop);
    node.addEventListener("keydown", e => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      const s = v.snap || (x1 - x0) / 50, o = origin(item);
      move(item, o[0] + d[0] * s, o[1] + d[1] * s);
    });
  };
  boxes.forEach((_, index) => grab(make("rect", { rx: 4, fill: "currentColor", "fill-opacity": 0.16, stroke: "currentColor", "stroke-opacity": 0.45, "stroke-width": 1.5 }, blocks), { index }));
  const tint = ["#60A5FA", "#F472B6", "#2DD4BF", "#FBBF24", "#C084FC"];
  Object.keys(points).forEach((key, i) => {
    const g = make("g", {}, pins);
    g.dataset.key = key;
    make("circle", { r: 24, fill: "transparent" }, g);
    make("circle", { r: 14, fill: tint[i % 5], stroke: "#fff", "stroke-width": 2 }, g);
    make("text", { "text-anchor": "middle", dy: "0.36em", fill: "#0b0f16", style: "font:700 15px system-ui,sans-serif;pointer-events:none" }, g).textContent = key.slice(0, 2);
    grab(g, { key });
  });
  const sync = () => { if (active || timer) return; points = structuredClone(model.get("points")); boxes = structuredClone(model.get("boxes")); place(); };
  place();
  layers();
  model.on("change:layers", layers);
  model.on("change:points", sync);
  model.on("change:boxes", sync);
  return () => { clearTimeout(timer); model.off("change:layers", layers); model.off("change:points", sync); model.off("change:boxes", sync); };
}`;

export const BOARD_PY = `    def lh_board(points=None, boxes=None, *, xlim=(0, 10), ylim=(0, 10), snap=None, label="Drag board"):
        import base64, io, anywidget, marimo as mo, numpy as np, traitlets
        from PIL import Image
        class _LHBoard(anywidget.AnyWidget):
            points = traitlets.Dict().tag(sync=True)
            boxes = traitlets.List().tag(sync=True)
            view = traitlets.Dict().tag(sync=True)
            layers = traitlets.Dict().tag(sync=True)
            def draw(self, lines=(), heat=None, colors=None):
                """Redraw paths and the background in place; the board itself is never rebuilt."""
                src = ""
                if heat is not None:
                    z = np.asarray(heat, float)
                    # A yes/no region is a quiet tint; a field uses the full range.
                    stops = colors or [[0, "#0b0f16"], [1, "#1f4a5c"]] if colors or len(np.unique(z)) < 3 else [[0, "#0b0f16"], [0.02, "#213350"], [0.6, "#107d88"], [1, "#75e2bc"]]
                    low, high = float(np.nanmin(z)), float(np.nanmax(z))
                    t = np.nan_to_num((z - low) / max(high - low, 1e-12))
                    rgb = np.array([[int(c[i:i + 2], 16) for i in (1, 3, 5)] for _, c in stops], float)
                    img = np.stack([np.interp(t, [s for s, _ in stops], rgb[:, k]) for k in range(3)], -1)
                    buf = io.BytesIO()
                    Image.fromarray(img[::-1].astype(np.uint8)).save(buf, format="PNG")
                    src = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
                self.layers = dict(heat=src, lines=[dict(
                    x=np.asarray(l["x"], float).round(3).tolist(), y=np.asarray(l["y"], float).round(3).tolist(),
                    color=l.get("color", "#f472b6"), width=float(l.get("width", 3)),
                    dash=bool(l.get("dash")), dots=bool(l.get("dots"))) for l in lines])
            _esm = '''${BOARD_ESM}
'''
        xs, ys, half = [float(a) for a in xlim], [float(a) for a in ylim], (snap or 0) / 2
        view = dict(xlim=xs, ylim=ys, snap=snap, label=label, reach=[xs[0] + half, xs[1] - half, ys[0] + half, ys[1] - half])
        return mo.ui.anywidget(_LHBoard(points={str(k): [float(a) for a in p] for k, p in (points or {}).items()},
            boxes=[[float(a) for a in b] for b in boxes or []], view=view, layers={}))`;
