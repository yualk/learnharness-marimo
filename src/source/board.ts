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
  svg.style.cssText = "display:block;width:100%;height:auto;user-select:none;border-radius:6px;background:color-mix(in srgb, currentColor 5%, transparent)";
  make("style", {}, svg).textContent = "[role=button]{outline:none}[role=button]:focus-visible>.pin,rect:focus-visible{stroke:var(--lh-tangle,#60a5fa);stroke-width:4;stroke-opacity:1}.pin{transition:r .12s ease-out}g:hover>.pin{r:16px}g:active>.pin{r:17px}.pulse{opacity:0;pointer-events:none}" +
    "@media (prefers-reduced-motion:no-preference){.lh-board:not([data-used]) .pulse{animation:lh-pulse 2.2s ease-out 4}}@keyframes lh-pulse{0%{r:14px;opacity:.7}70%,100%{r:30px;opacity:0}}";
  const heat = make("image", { width: W, height: H, preserveAspectRatio: "none", style: "image-rendering:pixelated" }, svg);
  const paths = make("g", { "pointer-events": "none" }, svg), blocks = make("g", {}, svg), pins = make("g", {}, svg);
  box.append(svg);
  if (v.label && !["Drag board", "Map"].includes(v.label)) {
    const note = document.createElement("div");
    note.style.cssText = "margin-top:0.5rem;font-size:0.82rem;line-height:1.4;opacity:0.72;text-align:center";
    note.textContent = v.label;
    box.append(note);
  }
  el.replaceChildren(box);
  let points = { ...model.get("points") }, boxes = model.get("boxes").slice(), timer, active;
  const pending = new Set(), handles = [];
  // Python redraws while you drag: send the next position once the last drawing arrives, or after 60 ms if nothing was drawn.
  let busy = false, sending = false;
  const send = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!pending.size) return;
    let pinsChanged = false, boxesChanged = false;
    for (const item of pending) {
      item.committed = origin(item);
      if (item.key !== undefined) pinsChanged = true;
      else boxesChanged = true;
    }
    pending.clear();
    busy = sending = true;
    if (pinsChanged) model.set("points", { ...points });
    if (boxesChanged) model.set("boxes", boxes.slice());
    sending = false;
    model.save_changes();
  };
  const drawn = () => { layers(); busy = false; if (pending.size) send(); };
  const layers = () => {
    const { heat: src = "", lines = [] } = model.get("layers") || {};
    if (heat.getAttribute("href") !== src) heat.setAttribute("href", src);
    paths.replaceChildren(...lines.map(l => {
      if (l.dots) {
        // A few dots are joints or markers and need to be seen; many dots are a cloud.
        const few = l.x.length < 13, g = make("g", { fill: l.color });
        if (few) g.setAttribute("style", "stroke:var(--lh-bg, #1b1b1b);stroke-width:2.5");
        l.x.forEach((x, i) => make("circle", { cx: X(x), cy: Y(l.y[i]), r: few ? Math.max(7.5, l.width / 2) : l.width / 2 }, g));
        return g;
      }
      const p = make("polyline", { points: l.x.map((x, i) => X(x) + "," + Y(l.y[i])).join(" "), fill: "none", stroke: l.color, "stroke-width": l.width * 1.4, "stroke-linejoin": "round", "stroke-linecap": "round" });
      if (l.dash) p.setAttribute("stroke-dasharray", "2 9");
      return p;
    }));
  };
  const place = ({ node: n, key, index: i }) => {
    if (key !== undefined) {
      const [x, y] = points[key];
      n.setAttribute("transform", "translate(" + X(x) + " " + Y(y) + ")");
      n.setAttribute("aria-label", n.dataset.key + " at " + x + ", " + y);
    } else {
      const [l, r, b, t] = boxes[i];
      for (const [k, a] of Object.entries({ x: X(l), y: Y(t), width: (r - l) * S, height: (t - b) * S })) n.setAttribute(k, a);
      n.setAttribute("aria-label", "Obstacle " + (i + 1) + " at " + l + ", " + b);
    }
  };
  let rect, rectFrame;
  const updateRect = () => {
    if (!active || rectFrame !== undefined) return;
    rect = svg.getBoundingClientRect();
    rectFrame = requestAnimationFrame(() => { rectFrame = undefined; });
  };
  const resize = new ResizeObserver(updateRect);
  resize.observe(svg);
  const at = e => [x0 + (e.clientX - rect.left) / rect.width * (x1 - x0), y1 - (e.clientY - rect.top) / rect.height * (y1 - y0)];
  const origin = item => item.key !== undefined ? points[item.key] : [boxes[item.index][0], boxes[item.index][2]];
  const move = (item, x, y) => {
    if (item.key !== undefined) {
      x = snap(fit(x, v.reach[0], v.reach[1]));
      y = snap(fit(y, v.reach[2], v.reach[3]));
      if (points[item.key][0] === x && points[item.key][1] === y) return;
      points[item.key] = [x, y];
    } else {
      const [l, r, b, t] = boxes[item.index], w = r - l, h = t - b;
      const left = fit(l + snap(x - l), x0, x1 - w), low = fit(b + snap(y - b), y0, y1 - h);
      if (left === l && low === b) return;
      boxes[item.index] = [left, left + w, low, low + h];
      x = left; y = low;
    }
    place(item);
    if (item.committed[0] === x && item.committed[1] === y) pending.delete(item);
    else pending.add(item);
    if (pending.size) busy ? timer ??= setTimeout(send, 60) : send();
  };
  const grab = (node, item) => {
    item.node = node;
    handles.push(item);
    node.style.touchAction = "none";
    node.style.cursor = "grab";
    node.setAttribute("tabindex", "0");
    node.setAttribute("role", "button");
    node.addEventListener("pointerdown", e => {
      if (active || e.button) return;
      e.preventDefault();
      node.focus({ preventScroll: true });
      node.setPointerCapture(e.pointerId);
      rect = svg.getBoundingClientRect();
      const [x, y] = at(e), o = origin(item);
      active = { node, id: e.pointerId, dx: x - o[0], dy: y - o[1] };
      window.addEventListener("scroll", updateRect, true);
      node.style.cursor = "grabbing";
      box.dataset.used = "";
    });
    const owns = e => active?.node === node && active.id === e.pointerId;
    node.addEventListener("pointermove", e => {
      if (!owns(e)) return;
      updateRect();
      const [x, y] = at(e);
      move(item, x - active.dx, y - active.dy);
    });
    const drop = e => {
      if (!owns(e)) return;
      window.removeEventListener("scroll", updateRect, true);
      if (rectFrame !== undefined) cancelAnimationFrame(rectFrame);
      rectFrame = active = undefined;
      node.style.cursor = "grab";
      send();
    };
    node.addEventListener("lostpointercapture", drop);
    node.addEventListener("pointerup", drop);
    node.addEventListener("pointercancel", drop);
    node.addEventListener("keydown", e => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      box.dataset.used = "";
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
    // One lone handle is white, so its color never hints at a line it has nothing to do with.
    const fill = Object.keys(points).length > 1 ? tint[i % 5] : "#f8fafc";
    make("circle", { class: "pulse", r: 14, fill: "none", stroke: fill, "stroke-width": 2 }, g);
    make("circle", { class: "pin", r: 14, fill, stroke: fill === "#f8fafc" ? "#64748b" : "#fff", "stroke-width": 2 }, g);
    make("text", { "text-anchor": "middle", dy: "0.36em", fill: "#0b0f16", style: "font:700 15px system-ui,sans-serif;pointer-events:none" }, g).textContent = key.slice(0, 2);
    grab(g, { key });
  });
  const refresh = () => { for (const item of handles) { item.committed = origin(item); place(item); } };
  const sync = () => {
    if (sending || active || pending.size) return;
    points = { ...model.get("points") };
    boxes = model.get("boxes").slice();
    refresh();
  };
  refresh();
  layers();
  model.on("change:layers", drawn);
  model.on("change:points", sync);
  model.on("change:boxes", sync);
  return () => {
    window.removeEventListener("scroll", updateRect, true);
    resize.disconnect();
    if (rectFrame !== undefined) cancelAnimationFrame(rectFrame);
    clearTimeout(timer);
    model.off("change:layers", drawn);
    model.off("change:points", sync);
    model.off("change:boxes", sync);
  };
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
