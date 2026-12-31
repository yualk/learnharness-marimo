// Embedded Python AST normalizer, cell assembler, and interactive lh_* widget helpers.

// Turns plain Python cells ("# %%" between them) into a marimo notebook.
// Everything this writes is something the teacher no longer has to know, spend tokens on or get wrong.
export const ASSEMBLER_PY = String.raw`
import builtins as _lh_builtins
import re as _lh_re
import sys as _lh_sys
_LH_MODULES = {"mo": "import marimo as mo", "np": "import numpy as np", "pd": "import pandas as pd",
    "go": "import plotly.graph_objects as go", "px": "import plotly.express as px", "alt": "import altair as alt",
    "nx": "import networkx as nx", "make_subplots": "from plotly.subplots import make_subplots", "math": "import math"}
_LH_WIDGETS = set("""BezierCurve ChartPuck CircularRangeSlider CircularSlider EdgeDraw FormulaAnimation FormulaDAG GridDraw
    HeatmapSelect HoverZoom NestedTable ParallelCoordinates PlaySlider ScatterWidget SortableList SplineDraw TangleChoice
    TangleDistribution TangleLatex TangleSlider ThreeWidget""".split())
_LH_DISPLAY_WIDGETS = {"WidgetFlow"}
_LH_CANVASES = {"BezierCurve", "ChartPuck", "EdgeDraw", "GridDraw", "HeatmapSelect", "ScatterWidget", "SplineDraw", "lh_board"}
_LH_BOARD_WIDTH = ', width="min(46vw, var(--lh-board-height, 34rem))"'

def _lh_splice(src, edits):
    for a, b, text in sorted(edits, reverse=True):
        src = src[:a] + text + src[b:]
    return src

class _LHCell:
    def __init__(self, src):
        ast = _lh_ast
        self.src = src
        self.tree = ast.parse(src)
        self.lines = src.split("\n")
        self.starts = [0]
        for line in self.lines:
            self.starts.append(self.starts[-1] + len(line) + 1)
        table = _lh_symtable.symtable(src, "<cell>", "exec")
        self.defs, self.refs = [], set()
        for n in self.tree.body:
            self._scan(n, frozenset())
        self.defs = list(dict.fromkeys(self.defs))
        stack = list(table.get_children())
        while stack:
            tab = stack.pop()
            self.refs.update(s.get_name() for s in tab.get_symbols() if s.is_referenced() and s.is_global())
            stack.extend(tab.get_children())
        self.bare = self._bare()

    def _scan(self, n, hidden):
        # symtable reports comprehension variables as cell names since Python 3.12, so bindings are read here.
        ast = _lh_ast
        if isinstance(n, ast.Name):
            if n.id not in hidden:
                self.refs.add(n.id) if isinstance(n.ctx, ast.Load) else self.defs.append(n.id)
            return
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            self.defs.append(n.name)
            args = getattr(n, "args", None)
            for part in [*n.decorator_list, *getattr(n, "bases", []), *([*args.defaults, *filter(None, args.kw_defaults)] if args else [])]:
                self._scan(part, hidden)
            return
        if isinstance(n, (ast.Import, ast.ImportFrom)):
            self.defs += [(a.asname or a.name).split(".")[0] for a in n.names]
            return
        if isinstance(n, ast.Lambda):
            return
        if isinstance(n, (ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            hidden = hidden | {x.id for g in n.generators for x in ast.walk(g.target) if isinstance(x, ast.Name)}
        if isinstance(n, ast.AugAssign) and isinstance(n.target, ast.Name):
            self.refs.add(n.target.id)
        for child in ast.iter_child_nodes(n):
            self._scan(child, hidden)

    def _bare(self):
        ast = _lh_ast
        owned = {id(n.value) for n in ast.walk(self.tree) if isinstance(n, ast.Attribute)}
        return {n.id for n in ast.walk(self.tree) if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load) and id(n) not in owned}

    def at(self, line, col):
        # AST columns count UTF-8 bytes.
        return self.starts[line - 1] + len(self.lines[line - 1].encode()[:col].decode())

    def span(self, node):
        return self.at(node.lineno, node.col_offset), self.at(node.end_lineno, node.end_col_offset)

    def controls(self):
        """Top-level names that hold an interactive control."""
        ast, found = _lh_ast, {}
        for n in self.tree.body:
            if not (isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name)):
                continue
            for call in (c for c in ast.walk(n.value) if isinstance(c, ast.Call)):
                f = call.func
                root = f.value if isinstance(f, ast.Attribute) and f.attr in ("from_callback", "from_paths", "from_records", "from_dataframe") else f
                if isinstance(root, ast.Name) and (root.id in _LH_WIDGETS or root.id in ("lh_board", "lh_compare", "lh_steps", "lh_formula", "lh_lenses", "lh_code_lab")):
                    found[n.targets[0].id] = root.id
                elif isinstance(root, ast.Name) and root.id == "lh_table" and any(kw.arg == "selection" and not (isinstance(kw.value, ast.Constant) and kw.value.value is None) for kw in call.keywords):
                    found[n.targets[0].id] = "lh_table"
                elif isinstance(f, ast.Attribute) and isinstance(f.value, ast.Attribute) and _lh_attr(f.value, "mo", "ui") and f.attr != "anywidget":
                    # A long row of numbers needs the full width; it cannot sit in a side rail.
                    table = call.args[0] if f.attr == "matrix" and call.args else None
                    row = table.elts[0] if isinstance(table, ast.List) and table.elts else None
                    found.setdefault(n.targets[0].id, "wide_matrix" if isinstance(row, ast.List) and len(row.elts) > 4 else f.attr)
        return found

def _lh_hoist_imports(cells):
    """One import cell: repeated imports are otherwise a duplicate-definition error."""
    ast, seen, out = _lh_ast, [], []
    for cell in cells:
        edits = []
        for n in cell.tree.body:
            if not isinstance(n, (ast.Import, ast.ImportFrom)):
                continue
            for a in n.names:
                line = ast.unparse(ast.Import([a]) if isinstance(n, ast.Import) else ast.ImportFrom(n.module, [a], n.level))
                if line not in seen:
                    seen.append(line)
            a, b = cell.span(n)
            tail = _lh_re.match(r"[ \t]*;[ \t]*", cell.src[b:])
            edits.append((a, b + (tail.end() if tail else 0), ""))
        out.append(_LHCell(_lh_splice(cell.src, edits).strip("\n")) if edits else cell)
    return seen, out

def _lh_split_reads(cells):
    """A control's value is only readable in a later cell, so start one where the first read happens."""
    ast, out, queue = _lh_ast, [], list(cells)
    while queue:
        cell = queue.pop(0)
        names, seen = cell.controls(), set()
        for n in cell.tree.body:
            reads = {x.value.id for x in ast.walk(n) if isinstance(x, ast.Attribute) and isinstance(x.ctx, ast.Load)
                     and isinstance(x.value, ast.Name) and x.attr not in ("from_callback", "form", "batch", "set_image", "set_after", "draw", "add")}
            if reads & seen and not isinstance(n, (ast.FunctionDef, ast.ClassDef)):
                at = cell.at(min([n.lineno] + [d.lineno for d in getattr(n, "decorator_list", [])]), 0) if n.col_offset == 0 else cell.span(n)[0]
                out.append(_LHCell(cell.src[:at].rstrip("; \t\n")))
                queue.insert(0, _LHCell(cell.src[at:]))
                break
            if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name) and n.targets[0].id in names:
                seen.add(n.targets[0].id)
        else:
            out.append(cell)
    return out

def _lh_wrap_widgets(cell):
    ast, edits = _lh_ast, []
    for n in cell.tree.body:
        if isinstance(n, ast.Assign) and isinstance(n.value, ast.Call):
            f = n.value.func
            root = f.value if isinstance(f, ast.Attribute) and f.attr in ("from_callback", "from_paths", "from_records", "from_dataframe") else f
            if isinstance(root, ast.Name) and root.id in _LH_WIDGETS:
                a, b = cell.span(n.value)
                edits += [(a, a, "mo.ui.anywidget("), (b, b, ")")]
    return _LHCell(_lh_splice(cell.src, edits)) if edits else cell

def _lh_share_private(cells):
    """marimo hides _names from other cells. When another cell needs one, give it a public name."""
    for i, cell in enumerate(cells):
        for name in cell.defs:
            if not name.strip("_") or not name.startswith("_") or any(name in c.defs for c in cells if c is not cells[i]) or not any(name in c.refs for j, c in enumerate(cells) if j != i):
                continue
            public, everything = name.lstrip("_"), "\n".join(c.src for c in cells)
            while not public.isidentifier() or public in _LH_MODULES or hasattr(_lh_builtins, public) or _lh_re.search(r"\b" + public + r"\b", everything):
                public = "shared_" + public
            for j, c in enumerate(cells):
                if j == i or name in c.refs:
                    cells[j] = _LHCell(_lh_re.sub(r"(?<![\w.])" + name + r"(?!\w)", public, c.src))

def _lh_localize(cells):
    """fig, i or x reused in several cells become private to each cell, unless another cell needs them."""
    ast, owners = _lh_ast, {}
    for i, cell in enumerate(cells):
        for name in cell.defs:
            owners.setdefault(name, []).append(i)
    for name, where in owners.items():
        if len(where) < 2 or name.startswith("_") or any(name in c.refs for i, c in enumerate(cells) if i not in where):
            continue
        plans = []
        for i in where:
            cell = cells[i]
            # A function's own parameter of the same name is a different variable; leave its body alone.
            owners_in = [n for n in ast.walk(cell.tree) if isinstance(n, (ast.FunctionDef, ast.Lambda)) and any(isinstance(a, ast.arg) and a.arg == name for a in ast.walk(n.args))]
            inside = {id(x) for n in owners_in for part in (n.body if isinstance(n.body, list) else [n.body]) for x in ast.walk(part)}
            nodes = [n for n in ast.walk(cell.tree) if isinstance(n, ast.Name) and n.id == name and id(n) not in inside]
            other = any(getattr(n, "name", None) == name or
                        (isinstance(n, ast.alias) and (n.asname or n.name) == name) or
                        (isinstance(n, (ast.Global, ast.Nonlocal)) and name in n.names) for n in ast.walk(cell.tree))
            quoted = _lh_sys.version_info < (3, 12) and any(n in nodes for s in ast.walk(cell.tree) if isinstance(s, ast.JoinedStr) for n in ast.walk(s))
            # A read before the first assignment would need the other cell's value.
            first = min(nodes, key=lambda n: cell.span(n)) if nodes else None
            order = next((n for n in cell.tree.body if any(x in nodes for x in ast.walk(n))), None)
            early = order is not None and isinstance(order, (ast.Expr, ast.AugAssign))
            if other or quoted or first is None or early or "_" + name in cell.refs | set(cell.defs):
                break
            plans.append((i, [(*cell.span(n), "_" + name) for n in nodes]))
        else:
            for i, edits in plans:
                cells[i] = _LHCell(_lh_splice(cells[i].src, edits))

def _lh_show_controls(cells):
    """A control nobody displays cannot be used. Show it where it is made."""
    ast, shown = _lh_ast, set().union(*(c.bare for c in cells)) if cells else set()
    for i, cell in enumerate(cells):
        hidden = [n for n in cell.controls() if n not in shown and not n.startswith("_")]
        if hidden and not isinstance(cell.tree.body[-1], ast.Expr):
            view = hidden[0] if len(hidden) == 1 else "mo.hstack([" + ", ".join(hidden) + '], wrap=True, justify="start", gap=1.5)'
            cells[i] = _LHCell(cell.src.rstrip() + "\n" + view)

def _lh_plain_numbers(cells):
    """A colored number promises a matching mark in a chart. Without one, it is shown in plain ink."""
    ast, rest, calls = _lh_ast, "", []
    for i, cell in enumerate(cells):
        edits = []
        for n in ast.walk(cell.tree):
            if isinstance(n, ast.Call) and getattr(n.func, "id", "") in ("lh_formula", "lh_title"):
                edits.append((*cell.span(n), ""))
                if n.func.id == "lh_formula" and n.keywords:
                    calls.append((i, n))
        rest += _lh_splice(cell.src, edits) + "\n"
    if "series" in rest:
        return
    used = {m.lower() for m in _lh_re.findall(r"""["'](#?\w+)["']""", rest)}
    if "lh_line(" in rest:
        used.add("blue")
        if _lh_re.search(r"lh_line\([^)]*(True|reference)", rest):
            used.add("pink")
    for i, n in calls:
        plain = [k.arg for k in n.keywords if isinstance(k.value, ast.Tuple) and len(k.value.elts) == 5
                 and isinstance(k.value.elts[4], ast.Constant) and str(k.value.elts[4].value).lower() not in used]
        if plain and "_plain" not in [k.arg for k in n.keywords]:
            at = cells[i].span(n.keywords[-1].value)[1]
            cells[i] = _LHCell(_lh_splice(cells[i].src, [(at, at, ", _plain=" + repr(plain))]))

def _lh_tidy_text(cells):
    """Bold marks inside $math$ would show as stars, and a whole-number dial would read 45.0."""
    ast = _lh_ast
    dials = {k for c in cells for k, v in c.controls().items() if v == "CircularSlider"}
    for i, cell in enumerate(cells):
        src = _lh_re.sub(r"(?<![\\$])\$(?=[^\s$])[^$\n]*(?<!\s)\$(?!\$)",
                         lambda m: _lh_re.sub(r"(?<![\w)\]*])\*\*(?=\S)([^*$]+?)(?<=\S)\*\*(?![\w*])", r"\1", m[0]), cell.src)
        reads = {n.targets[0].id for n in ast.walk(cell.tree) if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name)
                 and any(_lh_re.fullmatch(d + r"""\.value(\[["']value["']\])?""", ast.unparse(n.value)) for d in dials)}
        shown = {n.value.id for n in ast.walk(cell.tree) if isinstance(n, ast.FormattedValue) and isinstance(n.value, ast.Name) and not n.format_spec and n.conversion == -1}
        for name in reads & shown:
            src = _lh_re.sub(r"(?<!\{)\{" + name + r"\}(?!\})", "{" + name + ":g}", src)
        # "+ Add" is a bullet point to marimo, not a plus sign.
        src = _lh_re.sub(r"""(\blabel=f?)(["'])([+\-*] )""", r"\1\2\\\\\3", src)
        if src != cell.src:
            cells[i] = _LHCell(src)
def _lh_level_margins(cells):
    """Charts side by side or across lenses need the same top margin and height to line up without shifting."""
    ast = _lh_ast
    for i, cell in enumerate(cells):
        has_lenses = any(isinstance(c, ast.Call) and getattr(c.func, "id", "") == "lh_lenses" for c in ast.walk(cell.tree))
        rows = [c for c in ast.walk(cell.tree) if isinstance(c, ast.Call) and _lh_attr(c.func, "mo", "hstack")]
        paired = has_lenses or any(sum(getattr(n, "id", "") == "lh_plotly" for n in ast.walk(row)) > 1 for row in rows)
        if not paired:
            continue
        edits = []
        tops = [k.value for c in ast.walk(cell.tree) if isinstance(c, ast.Call) and getattr(c.func, "attr", "") == "update_layout"
                for m in c.keywords if m.arg == "margin" and isinstance(m.value, ast.Call)
                for k in m.value.keywords if k.arg == "t" and isinstance(k.value, ast.Constant) and isinstance(k.value.value, (int, float))]
        if len({t.value for t in tops}) > 1:
            hi = str(max(t.value for t in tops))
            edits.extend((*cell.span(t), hi) for t in tops)
        heights = []
        for c in ast.walk(cell.tree):
            if isinstance(c, ast.Call) and getattr(c.func, "id", "") == "lh_plotly":
                h_node = next((k.value for k in c.keywords if k.arg == "height" and isinstance(k.value, ast.Constant) and isinstance(k.value.value, (int, float))), None)
                if h_node is None and len(c.args) >= 2 and isinstance(c.args[1], ast.Constant) and isinstance(c.args[1].value, (int, float)):
                    h_node = c.args[1]
                if h_node is not None:
                    heights.append(h_node)
        if len({h.value for h in heights}) > 1:
            hi_h = str(max(h.value for h in heights))
            edits.extend((*cell.span(h), hi_h) for h in heights)
        if edits:
            cells[i] = _LHCell(_lh_splice(cell.src, edits))

def _lh_pair_panes(cells):
    """Put a drawing canvas or code lab beside its dependent panel/chart, without rebuilding the control."""
    ast = _lh_ast
    if any("lh_pane" in {n.id if isinstance(n, ast.Name) else n.attr for n in ast.walk(c.tree) if isinstance(n, (ast.Name, ast.Attribute))} for c in cells):
        return
    has_tabs = any({"tabs", "lh_lenses"} & {n.id if isinstance(n, ast.Name) else n.attr for n in ast.walk(c.tree) if isinstance(n, (ast.Name, ast.Attribute))} for c in cells)
    tall = {"lh_board", "lh_compare", "lh_steps"}
    left = [(i, {k for k, v in c.controls().items() if v in _LH_CANVASES or v in tall or v in ("matrix", "lh_code_lab")}) for i, c in enumerate(cells)]
    left = [(i, names) for i, names in left if names and isinstance(cells[i].tree.body[-1], ast.Expr) and names & cells[i].bare and "lh_plotly" not in cells[i].refs]
    if len(left) != 1:
        return
    i, names = left[0]
    is_codelab = "lh_code_lab" in cells[i].refs
    if has_tabs and not is_codelab:
        return
    # A trace may produce the plotted history alongside the stepper, and a wipe
    # may share its slider with the spectrum without the spectrum reading it.
    is_tall = bool(tall & cells[i].refs)
    reach = set(cells[i].defs) if is_tall else set(names)
    right = []
    for j in range(i + 1, len(cells)):
        if reach & cells[j].refs:
            reach |= set(cells[j].defs)
            if isinstance(cells[j].tree.body[-1], ast.Expr) and ((not has_tabs and "lh_plotly" in cells[j].refs) or (is_codelab and ".panel" in cells[j].src)):
                right.append(j)
    if is_codelab and len(right) > 1:
        # Pair the editor directly beside its checks cell; full-width charts stay below.
        panels = [j for j in right if ".panel" in cells[j].src and "lh_plotly" not in cells[j].refs]
        if len(panels) == 1:
            right = panels
    if len(right) != 1:
        return
    # Two charts already share the width; a third column would squeeze them and leave a hole under the controls.
    if "lh_board" not in cells[i].refs and any(isinstance(c, ast.Call) and _lh_attr(c.func, "mo", "hstack") and sum(getattr(n, "id", "") == "lh_plotly" for n in ast.walk(c)) > 1 for c in ast.walk(cells[right[0]].tree)):
        return
    if is_tall:
        _lh_tuck_readings(cells, right[0])
    width_kw = _LH_BOARD_WIDTH if "lh_board" in cells[i].refs else (', width="clamp(24rem, 56vw, 48rem)"' if is_codelab else "")
    for j, side in ((i, "left"), (right[0], "right")):
        a, b = cells[j].span(cells[j].tree.body[-1].value)
        cells[j] = _LHCell(_lh_splice(cells[j].src, [(a, a, "lh_pane("), (b, b, ', "' + side + '"' + (width_kw if side == "left" else "") + ")")]))

def _lh_tuck_readings(cells, j):
    """Keep a chart's trailing readings and cue together, without moving assignments between cells."""
    ast = _lh_ast
    chart = cells[j]
    body = chart.tree.body
    def reading(n):
        return isinstance(n, ast.Expr) and isinstance(n.value, ast.Call) and (
            getattr(n.value.func, "id", "") == "lh_metrics" or _lh_attr(n.value.func, "mo", "md"))
    first = len(body) - 1
    while first and reading(body[first]):
        first -= 1
    start = body[first]
    if not isinstance(start, ast.Expr):
        return
    if not isinstance(start.value, ast.Name) and not any(isinstance(n, ast.Name) and n.id == "lh_plotly" for n in ast.walk(start)):
        return
    # Only take a metrics strip and a single caption, never the next section.
    outputs = [(chart, n) for n in body[first:]]
    end = j + 1
    while end < len(cells) and len(outputs) < 3:
        following = cells[end].tree.body
        if not all(reading(n) for n in following):
            break
        if len(outputs) + len(following) > 3 or (len(outputs) == 2 and not _lh_attr(following[0].value.func, "mo", "md")):
            break
        outputs.extend((cells[end], n) for n in following)
        end += 1
    if len(outputs) < 2 or not any(isinstance(n, ast.Name) and n.id == "lh_metrics" for _, expr in outputs for n in ast.walk(expr)):
        return
    parts = [c.src[slice(*c.span(expr.value))] for c, expr in outputs]
    src = _lh_splice(chart.src, [(chart.span(start)[0], chart.span(body[-1])[1], "mo.vstack([" + ", ".join(parts) + "])")])
    cells[j:end] = [_LHCell(src)]

def _lh_cell_text(args, body, defs):
    ast, keep = _lh_ast, set()
    for n in ast.walk(ast.parse(body)):
        if isinstance(n, (ast.Constant, ast.JoinedStr)) and n.end_lineno > n.lineno and (isinstance(n, ast.JoinedStr) or isinstance(n.value, (str, bytes))):
            keep.update(range(n.lineno + 1, n.end_lineno + 1))
    lines = [line if i in keep or not line.strip() else "    " + line for i, line in enumerate(body.split("\n"), 1)]
    tail = "    return" + (" " + ", ".join(defs) + ("," if len(defs) == 1 else "") if defs else "")
    return "@app.cell\ndef _(" + ", ".join(args) + "):\n" + "\n".join(lines) + "\n" + tail + "\n"

def _lh_assemble(code, notices):
    ast = _lh_ast
    if _lh_re.search(r"^\s*@app\.|\bApp\s*\(|^\s*app\s*=", code, _lh_re.M):
        return code
    try:
        cells = [_LHCell(part.strip("\n")) for part in _lh_re.split(r"(?m)^#[ \t]*%%.*$", code)]
    except (SyntaxError, ValueError):
        return code  # Validation reports the error against the source the teacher sent.
    cells = [c for c in cells if c.tree.body]
    if not cells:
        return code
    imports, cells = _lh_hoist_imports(cells)
    cells = [c for c in cells if c.tree.body]
    # A cell shows only its last line, so a title above a control gets its own cell.
    for i in range(len(cells) - 1, -1, -1):
        first = cells[i].tree.body[0]
        if len(cells[i].tree.body) > 1 and isinstance(first, ast.Expr) and isinstance(first.value, ast.Call) and getattr(first.value.func, "id", "") == "lh_title":
            end = cells[i].span(first)[1]
            cells[i:i + 1] = [_LHCell(cells[i].src[:end]), _LHCell(cells[i].src[end:].lstrip("; \t\n"))]
    cells = _lh_split_reads(cells)
    cells = [_lh_wrap_widgets(c) for c in cells]
    _lh_share_private(cells)
    _lh_localize(cells)
    _lh_show_controls(cells)
    _lh_plain_numbers(cells)
    _lh_tidy_text(cells)
    _lh_level_margins(cells)
    _lh_pair_panes(cells)
    known = {n for c in cells for n in c.defs}
    bound = {(a.asname or a.name).split(".")[0] for line in imports for a in ast.parse(line).body[0].names}
    for name in sorted(set().union(*(c.refs for c in cells)) - known - bound - set(dir(_lh_builtins))) if cells else []:
        line = _LH_MODULES.get(name) or ("from wigglystuff import " + name if (name in _LH_WIDGETS or name in _LH_DISPLAY_WIDGETS) else "")
        if line:
            imports.append(line)
            bound.add(name)
    if imports:
        cells.insert(0, _LHCell("\n".join(imports)))
    owners = {n for c in cells for n in c.defs if not n.startswith("_")}
    notices.append("assembled_cells")
    return "\n\n".join(_lh_cell_text(sorted((c.refs - set(c.defs)) & owners), c.src, sorted(n for n in set(c.defs) if not n.startswith("_"))) for c in cells)
`;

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

// Keep the form itself bound to the notebook name so submissions invalidate downstream cells.
export const CODE_LAB_PY = String.raw`    def lh_code_lab(starter, *, language="python", label="", submit_label="Run & Check", min_height=None):
        """Python runs as trusted notebook code in a fresh namespace, not a security sandbox."""
        import marimo as mo
        from html import escape
        from reprlib import repr as short

        def hint_for(hints, key):
            return hints.get(key, hints.get("default")) if isinstance(hints, dict) else hints

        def message(exc):
            return f"{type(exc).__name__}: {exc}"

        class CodeLabResult:
            def __init__(self, submitted, rows, *, error=None, fn=None, df=None, expected_df=None, hint=None):
                self.submitted, self.rows, self.error = submitted, rows, error
                self.fn, self.df, self.expected_df = fn, df, expected_df
                self.passed, self.total = sum(r["ok"] for r in rows), len(rows)
                self.first_failure = next((r for r in rows if not r["ok"]), None)
                self.ok = error is None and self.first_failure is None and self.total > 0
                status = f"{self.passed} / {self.total} checks passing" if submitted else f"Starter code — edit & click {submit_label} (Ctrl+Enter)"
                success, failure = "light-dark(#0f766e, #2dd4bf)", "light-dark(#b91c1c, #fb7185)"
                tone = success if self.ok else (failure if submitted else "currentColor")
                body = [f'<div style="display:flex;align-items:center;gap:.45rem;margin-bottom:.25rem"><strong style="color:{tone}">{escape(status)}</strong></div>']
                for row in rows:
                    color, symbol = (success, "✓") if row["ok"] else (failure, "✗")
                    mark = f'<span style="color:{color};font-weight:700">{symbol}</span>'
                    body.append(f'<div style="border-top:1px solid color-mix(in srgb,currentColor 14%,transparent);padding:.2rem 0">{mark} {escape(str(row["name"]))}</div>')
                bad = self.first_failure
                if error:
                    body.append(f'<code style="display:block;margin-top:.35rem;color:{failure}">{escape(error)}</code>')
                elif bad:
                    for key in ("input", "expected", "actual"):
                        body.append(f'<div style="font-size:.84rem;opacity:.88">{key.capitalize()}: <code>{escape(short(bad[key]))}</code></div>')
                    hint = bad["hint"]
                if hint and not self.ok:
                    body.append(f'<div style="margin-top:.25rem;font-size:.86rem"><strong>Hint:</strong> {escape(str(hint))}</div>')
                self.panel = mo.Html('<section class="lh-code-lab" style="font-size:.88rem;line-height:1.55;overflow-wrap:anywhere;font-variant-numeric:tabular-nums">' + ''.join(body) + '</section>')

        class _LHCodeLab(mo.ui.form):
            @property
            def submitted(self):
                return self.value is not None
            @property
            def code(self):
                return self.value if self.submitted else starter

            def check_python(self, entry, cases, *, tol=1e-4, hints=None, globals_env=None):
                import math, sys, numpy as np
                env = {"math": math, "np": np, **(globals_env or {})}
                rows = [dict(name=name, input=args, expected=expected, actual=None, ok=False,
                             hint=extra[0] if extra else hint_for(hints, name)) for name, args, expected, *extra in cases]
                limit = sys.getrecursionlimit()
                try:
                    sys.setrecursionlimit(min(limit, 500))
                    exec(compile(self.code, "<challenge>", "exec"), env)
                    fn = env.get(entry)
                    if not callable(fn):
                        raise TypeError(f"Define a callable named {entry}")
                    for row in rows:
                        args, expected = row["input"], row["expected"]
                        try:
                            actual = fn(**args) if isinstance(args, dict) else fn(*args) if isinstance(args, tuple) else fn(args)
                            row["actual"] = actual
                            if isinstance(expected, (float, np.floating, np.ndarray)):
                                row["ok"] = np.shape(actual) == np.shape(expected) and bool(np.allclose(actual, expected, atol=tol, rtol=tol))
                            else:
                                row["ok"] = bool(actual == expected)
                        except (Exception, SystemExit) as exc:
                            row["actual"] = message(exc)
                except (Exception, SystemExit) as exc:
                    return CodeLabResult(self.submitted, rows, error=message(exc), hint=hint_for(hints, "error"))
                finally:
                    sys.setrecursionlimit(limit)
                return CodeLabResult(self.submitted, rows, fn=fn)

            def check_sql(self, tables, expected, *, order_sensitive=False, hints=None):
                import sqlite3, pandas as pd
                from collections import Counter
                from contextlib import closing
                allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}
                def authorize(action, arg1, arg2, db, trigger):
                    return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY
                def records(frame):
                    return [tuple(None if pd.isna(v) else v for v in row) for row in frame.itertuples(index=False, name=None)]
                target = pd.DataFrame()
                try:
                    with closing(sqlite3.connect(":memory:")) as conn:
                        for name, data in tables.items():
                            frame = data if isinstance(data, pd.DataFrame) else pd.DataFrame(data)
                            frame.to_sql(name, conn, index=False)
                        conn.set_authorizer(authorize)
                        target = pd.read_sql_query(expected, conn) if isinstance(expected, str) else pd.DataFrame(expected)
                        actual = pd.read_sql_query(self.code, conn)
                except Exception as exc:
                    return CodeLabResult(self.submitted, [dict(name="Query", ok=False)], error=message(exc),
                                         df=pd.DataFrame(), expected_df=target, hint=hint_for(hints, "error"))
                want, got = list(target.columns), list(actual.columns)
                key, name = "columns", "Column names and order"
                if want == got:
                    want, got = records(target), records(actual)
                    if order_sensitive:
                        key, name = "order", "Rows in order"
                        for i in range(max(len(want), len(got))):
                            if want[i:i+1] != got[i:i+1]:
                                want, got, name = want[i:i+1], got[i:i+1], f"First mismatch at row {i + 1}"
                                break
                    else:
                        a, b = Counter(want), Counter(got)
                        missing, extra = a - b, b - a
                        want, got = next(iter(missing), None), next(iter(extra), None)
                        key, name = "rows", "Rows" if not missing and not extra else f"Missing rows: {missing.total()} · Extra rows: {extra.total()}"
                row = dict(name=name, ok=want == got, input=self.code, expected=want, actual=got, hint=hint_for(hints, key))
                return CodeLabResult(self.submitted, [row], df=actual, expected_df=target)

        if min_height is None:
            min_height = max(92, min(220, len(starter.splitlines()) * 24 + 34))
        editor = mo.ui.code_editor(value=starter, language=language, label=label, min_height=min_height)
        return _LHCodeLab(editor, bordered=False, submit_button_label=submit_label)`;

// lh_steps: records an algorithm's real states once, then steps through them in the browser without Python.
const STEPS_ESM = `
export function render({ model, el }) {
  const NS = "http://www.w3.org/2000/svg";
  const svgNode = (name, attrs, parent, text) => { const n = document.createElementNS(NS, name); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text !== undefined) n.textContent = text; parent?.append(n); return n; };
  const node = (name, cls, parent, text) => { const n = document.createElement(name); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; parent?.append(n); return n; };
  const { graph, levels, axes, frames } = model.get("trace"), last = frames.length - 1;
  const root = node("div", "lh-steps");
  node("style", "", root, CSS);
  const bar = node("div", "bar", root), saybox = node("div", "say", root), body = node("div", "body", root);
  const press = (text, label, act) => { const b = node("button", "", bar, text); b.type = "button"; b.title = label; b.setAttribute("aria-label", label); b.addEventListener("click", act); return b; };
  const places = window.lhSteps ??= {}, place = JSON.stringify([graph?.nodes.map(n => n.id), levels, axes, Object.keys(frames[0].grids), Object.keys(frames[0].lists)]);
  let at = -1, timer;
  const stop = () => { clearInterval(timer); timer = undefined; play.textContent = "\\u25B6"; play.title = "Play"; play.setAttribute("aria-label", "Play"); };
  const back = press("Back", "Previous step", () => { stop(); show(at - 1); });
  const next = press("Next", "Next step", () => { stop(); show(at + 1); });
  next.classList.add("main");
  const play = press("\\u25B6", "Play", () => {
    if (timer) return stop();
    if (at === last) show(0);
    play.textContent = "\\u275A\\u275A"; play.title = "Pause"; play.setAttribute("aria-label", "Pause");
    timer = setInterval(() => { if (!root.isConnected || at >= last) return stop(); show(at + 1); }, 1400);
  });
  const park = e => { if (e.source === window.parent && e.data?.type === "lh-marimo-parked" && timer) stop(); };
  window.addEventListener("message", park);
  const range = node("input", "", bar);
  range.type = "range"; range.min = 0; range.max = last; range.value = 0; range.setAttribute("aria-label", "Step");
  range.addEventListener("input", () => { stop(); show(Number(range.value)); });
  const count = node("span", "count", bar);
  root.addEventListener("keydown", e => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation(); stop(); show(at + d);
  });
  // Every caption shares one grid cell, so its height never changes between steps.
  const says = frames.map(f => {
    const n = node("div", "", saybox);
    n.setAttribute("aria-hidden", "true");
    node("p", "", n, f.say);
    if (f.ask) node("p", "ask", n, f.ask);
    return n;
  });
  saybox.setAttribute("aria-live", "polite");

  const nodes = {}, edges = [], key = {};
  if (graph) {
    const pane = node("div", "graph", body), wide = Math.max(...graph.nodes.map(n => n.x + n.w / 2)) + 14 + (levels.length ? 52 : 0), high = Math.max(...graph.nodes.map(n => n.y)) + 52, shift = levels.length ? 52 : 0;
    const svg = svgNode("svg", { viewBox: "0 0 " + wide + " " + high, role: "img", "aria-label": "Diagram. The text above describes each step." }, pane);
    svg.style.maxWidth = wide * 1.65 + "px";
    const tip = "lh-tip-" + Math.random().toString(36).slice(2);
    const marker = svgNode("marker", { id: tip, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 9, markerHeight: 9, markerUnits: "userSpaceOnUse", orient: "auto-start-reverse" }, svgNode("defs", {}, svg));
    svgNode("path", { d: "M0 0L8 4L0 8z", fill: "context-stroke" }, marker);
    const low = n => n.tag ? 28 : 15;
    const spot = Object.fromEntries(graph.nodes.map(n => [n.id, n]));
    levels.forEach((text, i) => { const y = [...new Set(graph.nodes.map(n => n.y))].sort((a, b) => a - b)[i]; if (y !== undefined) svgNode("text", { x: 2, y: y + 4, class: "level" }, svg, text); });
    for (const [a, b, cost] of graph.edges) {
      const p = spot[a], q = spot[b], dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1, g = svgNode("g", { class: "edge" }, svg);
      const reach = n => Math.min(n.w / 2 / Math.max(Math.abs(dx) / len, 1e-6), 15 / Math.max(Math.abs(dy) / len, 1e-6));
      const x1 = p.x + shift + (graph.tree ? 0 : dx / len * reach(p)), y1 = p.y + (graph.tree ? low(p) : dy / len * reach(p)), x2 = q.x + shift - (graph.tree ? 0 : dx / len * (reach(q) + 2)), y2 = q.y - (graph.tree ? 15 : dy / len * (reach(q) + 2));
      // Bend an edge that would otherwise pass through another node.
      const hit = graph.nodes.some(n => n !== p && n !== q && Math.abs(dy * (n.x - p.x) - dx * (n.y - p.y)) / len < 24 && (n.x - p.x) * dx + (n.y - p.y) * dy > 0 && (n.x - q.x) * dx + (n.y - q.y) * dy < 0);
      const both = !graph.tree && graph.edges.some(e => e[0] === b && e[1] === a), bend = hit ? 46 : both ? 14 : 0, mx = (x1 + x2) / 2 - dy / len * bend, my = (y1 + y2) / 2 + dx / len * bend;
      const line = svgNode("path", { d: "M" + x1 + " " + y1 + "Q" + mx + " " + my + " " + x2 + " " + y2, fill: "none" }, g);
      if (!graph.tree) line.setAttribute("marker-end", "url(#" + tip + ")");
      const cx = (x1 + 2 * mx + x2) / 4, cy = (y1 + 2 * my + y2) / 4;
      if (cost !== null) svgNode("text", { x: cx - dy / len * 9, y: cy + dx / len * 9 + 4, class: "cost" }, g, cost);
      svgNode("path", { d: "M" + (cx - 6) + " " + (cy - 6) + "l12 12m0 -12l-12 12", class: "cross" }, g);
      edges.push([a, b, g]);
    }
    for (const n of graph.nodes) {
      const g = svgNode("g", { class: "node", transform: "translate(" + (n.x + shift) + " " + n.y + ")" }, svg);
      svgNode("rect", { x: -n.w / 2, y: -15, width: n.w, height: low(n) + 15, rx: 7 }, g);
      nodes[n.id] = [g, svgNode("text", { y: 5 }, g), svgNode("text", { y: graph.tagged ? 21 : 30, class: graph.tagged ? "tag in" : "tag" }, g), n];
    }
    const legend = node("div", "key", pane);
    for (const [name, text] of [["on", "current"], ["done", "done"], ["path", "path"], ["cut", "skipped"]]) if (frames.some(f => f[name]?.length)) { const k = key[name] = node("span", name, legend); node("i", "", k); k.append(text); }
  }
  const side = node("div", "side", body);
  root.classList.toggle("wide", !frames.some(f => Object.keys(f.lists).length || Object.keys(f.grids).length));
  root.classList.toggle("flat", !graph);
  const num = v => typeof v === "number" ? String(Number.isInteger(v) ? v : Number(v.toFixed(Math.abs(v) < 1 ? 3 : 2))) : String(v);
  const hits = (marks, i, j, rows, cols) => marks?.some(m => Array.isArray(m) ? (m[0] === null || (m[0] + rows) % rows === i) && (m[1] === null || (m[1] + cols) % cols === j) : j < 0 ? (m + rows) % rows === i : rows === 1 ? (m + cols) % cols === j : (m + rows) % rows === i);
  function fill(i, side) {
    const f = frames[i], was = frames[i - 1] || f;
    side.replaceChildren();
    if (Object.keys(f.vars).length) { const strip = node("div", "vars", side); for (const [k, v] of Object.entries(f.vars)) { const n = node("span", k in was.vars && was.vars[k] !== v ? "changed" : "", strip); node("em", "", n, k); node("b", "", n, num(v)); } }
    for (const [name, items] of Object.entries(f.lists)) {
      const row = node("div", "list", side);
      node("em", "", row, name);
      const chips = node("div", "", row);
      items.forEach((v, j) => node("span", hits(f.mark[name], j, -1, items.length, 1) ? "mark" : "", chips, num(v)));
      if (!items.length) node("small", "", chips, "empty");
    }
    const wrap = Object.keys(f.grids).length ? node("div", "grids", side) : null;
    for (const [name, rows] of Object.entries(f.grids)) {
      const box = node("figure", "", wrap), cap = node("figcaption", "", box, name);
      const cols = rows[0]?.length ?? 0;
      node("small", "", cap, " " + rows.length + " \\u00D7 " + cols);
      if (!cols) { node("small", "", box, "empty"); continue; }
      if (axes[name]) node("small", "axes", box, axes[name][0] + " \\u2193  " + axes[name][1] + " \\u2192");
      const table = node("table", "", box), old = was.grids[name];
      // When most cells change, marking them all says nothing.
      const oldFlat = old && old !== rows && old.length === rows.length ? old.flat() : [];
      const limit = Math.max(1, oldFlat.length / 4);
      let news = 0, index = 0;
      if (oldFlat.length) compare: for (const row of rows) for (const value of row) {
        if (value !== oldFlat[index++] && ++news > limit) break compare;
      }
      const few = news <= limit;
      if (axes[name]) { const tr = node("tr", "", table); node("th", "", tr); rows[0].forEach((_, x) => node("th", "", tr, x)); }
      rows.forEach((r, y) => { const tr = node("tr", "", table); if (axes[name]) node("th", "", tr, y); r.forEach((v, x) => { const changed = news && few && old[y]?.[x] !== undefined && old[y][x] !== v; node("td", (hits(f.mark[name], y, x, rows.length, r.length) ? "mark" : "") + (changed ? " changed" : ""), tr, num(v)); }); });
    }
  }
  function show(i) {
    const step = Math.min(last, Math.max(0, i));
    if (step === at) return;
    says[at]?.setAttribute("aria-hidden", "true");
    at = step;
    const f = frames[at];
    says[at].setAttribute("aria-hidden", "false");
    fill(at, side);
    for (const id in nodes) {
      const [g, label, tag, n] = nodes[id], on = f.on.includes(id);
      g.setAttribute("class", "node" + (f.hide.includes(id) ? " hide" : on ? " on" : f.cut.includes(id) ? " cut" : f.done.includes(id) ? " done" : ""));
      label.setAttribute("y", n.tag && !f.tag[id] ? 11 : 5);
      label.textContent = f.label[id] ?? n.text;
      tag.textContent = f.tag[id] ?? "";
    }
    for (const [a, b, g] of edges) {
      const on = f.path.some((n, j) => n === a && f.path[j + 1] === b);
      g.setAttribute("class", "edge" + (f.hide.includes(a) || f.hide.includes(b) ? " hide" : on ? " path" : f.cut.includes(b) && !f.cut.includes(a) ? " cut stop" : f.cut.includes(b) ? " cut" : ""));
    }
    range.value = at; range.setAttribute("aria-valuetext", "Step " + (at + 1) + " of " + frames.length);
    count.textContent = at + 1 + " / " + frames.length;
    places[place] = at;
    // A disabled button would drop focus, and with it the arrow keys.
    back.setAttribute("aria-disabled", at === 0); next.setAttribute("aria-disabled", at === last);
  }
  el.replaceChildren(root);
  // Reserve the tallest step, so the lesson never jumps while stepping.
  const heights = window.lhStepHeights ??= new Map(), candidates = new Map();
  const every = Math.max(1, Math.ceil(frames.length / 80));
  const size = v => typeof v === "number" ? num(v).length : String(v);
  for (let i = 0; i <= last; i += every) {
    const f = frames[i];
    const shape = JSON.stringify([
      Object.entries(f.vars).map(([k,v]) => [k, size(v)]),
      Object.entries(f.lists).map(([k,v]) => [k, v.map(size)]),
      Object.entries(f.grids).map(([k,v]) => [k, v.length, v[0]?.length ?? 0])
    ]);
    candidates.set(shape, i);
  }
  const signature = JSON.stringify([place, ...candidates.keys()]);
  let width = 0;
  const reserve = () => {
    const now = Math.round(side.clientWidth);
    if (!now || now === width) return;
    width = now;
    const key = signature + width;
    let most = heights.get(key);
    if (most === undefined) {
      const probe = node("div", "side", root);
      probe.style.cssText = "position:absolute;visibility:hidden;width:" + width + "px";
      most = 0;
      for (const i of candidates.values()) { fill(i, probe); most = Math.max(most, probe.scrollHeight); }
      probe.remove();
      if (heights.size >= 24) heights.delete(heights.keys().next().value);
      heights.set(key, most);
    }
    side.style.minHeight = most + "px";
  };
  // Changing a control replays the algorithm; stay on the same step so the two runs can be compared.
  show(places[place] ?? 0);
  const watch = new ResizeObserver(reserve);
  watch.observe(side);
  return () => { window.removeEventListener("message", park); stop(); watch.disconnect(); };
}
const CSS = \`
.lh-steps { --a: var(--lh-tangle, #3b82f6); --f: var(--lh-fg, currentColor); --m: var(--lh-muted-fg, #8a8f98); --l: var(--lh-border, #8a8f9866); --b: var(--lh-bg, Canvas); color: var(--f); font: 14px/1.45 system-ui, sans-serif; }
.lh-steps * { box-sizing: border-box; }
.lh-steps .bar { display: flex; align-items: center; gap: .5rem; }
.lh-steps button { min-width: 2.25rem; height: 2rem; padding: 0 .75rem; border: 1px solid var(--l); border-radius: 6px; background: transparent; color: var(--f); font: inherit; cursor: pointer; }
.lh-steps button:last-of-type { padding: 0 .5rem; font-size: 11px; }
.lh-steps button.main { border-color: var(--a); background: color-mix(in srgb, var(--a) 16%, transparent); font-weight: 600; }
.lh-steps button:hover { background: color-mix(in srgb, var(--a) 24%, transparent); }
.lh-steps button[aria-disabled=true] { opacity: .4; cursor: default; }
.lh-steps :is(button, input):focus-visible { outline: 2px solid var(--a); outline-offset: 2px; }
.lh-steps input { flex: 1 1 4rem; min-width: 3rem; max-width: 18rem; accent-color: var(--a); }
.lh-steps .count { color: var(--m); font-variant-numeric: tabular-nums; white-space: nowrap; }
.lh-steps .say { display: grid; margin: .75rem 0; }
.lh-steps .say > div { grid-area: 1 / 1; }
.lh-steps .say > div[aria-hidden=true] { visibility: hidden; }
.lh-steps .say p { margin: 0; max-width: 72ch; font-size: 15px; }
.lh-steps .say .ask { margin-top: .25rem; color: var(--a); font-weight: 600; }
.lh-steps .body { display: flex; flex-wrap: wrap; gap: 1rem 2rem; align-items: flex-start; }
.lh-steps .graph { flex: 3.4 1 22rem; min-width: 0; }
.lh-steps svg { display: block; width: 100%; height: auto; margin-inline: auto; max-height: var(--lh-board-height, 480px); }
.lh-steps .side { flex: 1.8 1 14rem; min-width: 0; display: flex; flex-direction: column; gap: .8rem; justify-content: flex-start; }
.lh-steps .side:empty { display: none; }
.lh-steps svg text { fill: var(--f); text-anchor: middle; font: 600 15px system-ui, sans-serif; }
.lh-steps svg .level { text-anchor: start; fill: var(--m); font-size: 13px; font-weight: 500; }
.lh-steps svg .tag { font-size: 13px; font-weight: 500; fill: var(--m); paint-order: stroke; stroke: var(--b); stroke-width: 4.5px; }
.lh-steps svg .tag.in { stroke: none; fill: var(--f); }
.lh-steps svg .cost { font-size: 13.5px; font-weight: 600; fill: var(--f); paint-order: stroke; stroke: var(--b); stroke-width: 5px; }
.lh-steps .edge path { stroke: var(--m); stroke-width: 1.75; opacity: .82; }
.lh-steps .edge .cross { display: none; }
.lh-steps .edge.path path { stroke: var(--a); stroke-width: 3; opacity: 1; }
.lh-steps .edge.cut path { stroke-dasharray: 3 4; opacity: .45; }
.lh-steps .edge.stop .cross { display: inline; stroke: #e5484d; stroke-width: 2.4; stroke-dasharray: none; opacity: 1; }
.lh-steps .node rect { fill: var(--b); stroke: var(--m); stroke-width: 1.4; }
.lh-steps .node.on rect { fill: var(--a); stroke: var(--a); }
.lh-steps .node.on text, .lh-steps .node.cut text { stroke: none; }
.lh-steps .node.on :is(text:not(.tag), rect + text + .tag.in) { fill: var(--b); }
.lh-steps .node.done rect { fill: color-mix(in srgb, var(--m) 30%, var(--b)); }
.lh-steps .node.cut rect { stroke-dasharray: 3 3; }
.lh-steps .node.cut { opacity: .45; }
.lh-steps .hide { visibility: hidden; }
.lh-steps.wide .side { order: -1; flex: 1 1 100%; }
.lh-steps.flat td { min-width: 2.8rem; height: 2.4rem; font-size: 15px; }
.lh-steps .key { display: flex; flex-wrap: wrap; gap: .25rem 1rem; margin-top: .4rem; color: var(--m); font-size: 12px; }
.lh-steps .key span { display: inline-flex; align-items: center; gap: .35rem; }
.lh-steps .key i { width: 14px; height: 10px; border: 1.4px solid var(--m); border-radius: 3px; }
.lh-steps .key .on i { background: var(--a); border-color: var(--a); }
.lh-steps .key .done i { background: color-mix(in srgb, var(--m) 30%, var(--b)); }
.lh-steps .key .cut i { border-style: dashed; opacity: .6; }
.lh-steps .key .path i { height: 0; border: 0; border-top: 3px solid var(--a); border-radius: 0; }
.lh-steps em { color: var(--m); font-style: normal; font-size: 13px; }
.lh-steps .vars { display: flex; flex-wrap: wrap; gap: .4rem 1.4rem; }
.lh-steps .vars span { display: inline-flex; flex-direction: column; }
.lh-steps .vars b { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
.lh-steps .changed, .lh-steps .changed b { color: var(--a) !important; font-weight: 700; }
.lh-steps .list > div { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .2rem; min-height: 1.8rem; align-items: center; }
.lh-steps .list span { padding: .1rem .5rem; border: 1px solid var(--l); border-radius: 5px; font-variant-numeric: tabular-nums; }
.lh-steps .list small, .lh-steps figure small { color: var(--m); font-size: 12px; font-weight: 400; }
.lh-steps .mark { border-color: var(--a) !important; background: color-mix(in srgb, var(--a) 24%, transparent); font-weight: 600; box-shadow: inset 0 0 0 1px var(--a); }
.lh-steps .grids { display: flex; flex-wrap: wrap; gap: 1rem 1.6rem; align-items: flex-start; }
.lh-steps figure { margin: 0; max-width: 100%; overflow-x: auto; }
.lh-steps figcaption { font-weight: 600; font-size: 13px; }
.lh-steps .axes { display: block; }
.lh-steps table { margin-top: .3rem; border-collapse: collapse; }
.lh-steps td { min-width: 2.3rem; height: 2rem; padding: 0 .4rem; border: 1px solid var(--l); text-align: center; font-variant-numeric: tabular-nums; }
.lh-steps th { padding: 0 .45rem; border: 0; color: var(--m); font-size: 12px; font-weight: 400; text-align: center; }
\`;`;

export const STEPS_PY = `    def lh_steps(graph=None, *, levels=(), pos=None, axes=None):
        """Record steps with add(...), then show the result. Omitted state carries over; everything is copied."""
        import json, anywidget, marimo as mo, numpy as np, traitlets
        def names(value):
            if isinstance(value, str) and value not in known and value and all(c in known for c in value):
                return list(value)  # "SAG" means S, A, G
            return [] if value is None or value == "" else [str(value)] if isinstance(value, (str, int)) else sorted(map(str, value)) if isinstance(value, (set, frozenset)) else [str(v) for v in value]
        def plain(value):
            if isinstance(value, np.generic):
                value = value.item()
            if isinstance(value, float) and not np.isfinite(value):
                return "NaN" if value != value else "∞" if value > 0 else "−∞"
            return value if isinstance(value, (int, float)) and not isinstance(value, bool) else str(value)
        if graph:
            links = [(str(a), str(b), str(plain(cost)) if isinstance(cost, (str, int, float, np.number)) else None) for a, out in graph.items()
                for b, cost in (out.items() if isinstance(out, dict) else ((b, None) for b in out))]
            ids = list(dict.fromkeys([str(a) for a in graph] + [n for a, b, _ in links for n in (a, b)]))
            missing = [n for n in ids if pos and n not in {str(p) for p in pos}]
            if missing:
                raise ValueError(f"lh_steps: pos has no place for {', '.join(missing)}")
        known = ids if graph else []
        def layout(self, text):
            kids = {n: [b for a, b, _ in links if a == n] for n in ids}
            into = [b for _, b, _ in links]
            tops = [n for n in ids if n not in into] or ids[:1]
            # A plain chain reads left to right.
            tree = len(tops) == 1 and len(set(into)) == len(into) == len(ids) - 1 and any(len(k) > 1 for k in kids.values())
            tagged = tree and any(f["tag"] for f in self.frames)
            depth, line = {}, [(n, 0) for n in tops]
            for n, d in line:
                if n not in depth:
                    depth[n] = d
                    line += [(k, d + 1) for k in kids[n]]
            for n in ids:
                depth.setdefault(n, 0)
            size = {n: max(34, 9 * max(map(len, text[n])) + 16, *(7 * len(f["tag"].get(n, "")) + 16 for f in self.frames if tagged)) for n in ids}
            spot = {}
            if pos:
                xs, ys = zip(*pos.values())
                spot = {str(n): (40 + 460 * (x - min(xs)) / max(max(xs) - min(xs), 1e-9), 24 + 260 * (max(ys) - y) / max(max(ys) - min(ys), 1e-9)) for n, (x, y) in pos.items()}
            elif tree:
                edge = [0]
                def place(n):
                    if kids[n]:
                        at = [place(k) for k in kids[n]]
                        x = (at[0] + at[-1]) / 2
                    else:
                        x = edge[0] + size[n] / 2 + 10
                        edge[0] += size[n] + 20
                    spot[n] = (x, 24 + 84 * depth[n])
                    return x
                place(tops[0])
            else:
                rows = {}
                for n in ids:
                    rows.setdefault(depth[n], []).append(n)
                most = max(map(len, rows.values()))
                for d, row in rows.items():
                    for i, n in enumerate(row):
                        spot[n] = (44 + 118 * d, 24 + 88 * (i + (most - len(row)) / 2))
            return dict(nodes=[dict(id=n, text=n, x=spot[n][0], y=spot[n][1], w=size[n], tag=tagged and any(n in f["tag"] for f in self.frames)) for n in ids], edges=links, tree=tree, tagged=tagged)
        class _LHSteps(anywidget.AnyWidget):
            trace = traitlets.Dict().tag(sync=True)
            _esm = r'''${STEPS_ESM}
'''
        class _LHTrace:
            def __init__(self):
                self.frames = []
            def add(self, say, *, on=None, done=None, cut=None, hide=None, path=None, tag=None, label=None, vars=None, lists=None, grids=None, mark=None, ask=None):
                old = self.frames[-1] if self.frames else dict(done=[], cut=[], hide=[], tag={}, label={}, vars={}, lists={}, grids={})
                new = dict(say=str(say), ask=ask and str(ask), on=names(on), path=names(path),
                    done=old["done"] if done is None else names(done), cut=old["cut"] if cut is None else names(cut), hide=old["hide"] if hide is None else names(hide),
                    tag={**old["tag"], **{str(k): str(plain(v)) for k, v in (tag or {}).items()}},
                    label={**old["label"], **{str(k): str(plain(v)) for k, v in (label or {}).items()}},
                    vars={**old["vars"], **{str(k): plain(v) for k, v in (vars or {}).items()}},
                    lists={**old["lists"], **{str(k): [plain(x) for x in v] for k, v in (lists or {}).items()}},
                    grids={**old["grids"], **{str(k): [[plain(x) for x in r] for r in np.atleast_2d(np.asarray(v, dtype=object))] for k, v in (grids or {}).items()}},
                    mark={str(k): [[None if a is None else int(a) for a in m] if isinstance(m, (tuple, list)) else int(m) for m in (v if isinstance(v, (list, set)) else [v])] for k, v in (mark or {}).items()})
                lost = [n for n in [*new["on"], *new["path"], *new["done"], *new["cut"], *new["hide"], *new["tag"], *new["label"]] if n not in known] if graph else []
                lost += [n for n in new["mark"] if n not in new["lists"] and n not in new["grids"]]
                if lost:
                    raise ValueError(f"lh_steps: '{lost[0]}' is not in this drawing. Known: {', '.join([*known, *new['lists'], *new['grids']][:20])}")
                if len(self.frames) >= 300:
                    raise ValueError("lh_steps: more than 300 steps. Use a smaller example or record only the important steps.")
                self.frames.append(new)
                return self
            def _display_(self):
                # A control can leave the algorithm nothing to do; show that instead of an error.
                if not self.frames:
                    self.add("No steps to show for this setting.")
                drawing = layout(self, {n: {f["label"].get(n, n) for f in self.frames} for n in known}) if graph else None
                return mo.ui.anywidget(_LHSteps(trace=dict(graph=drawing, levels=[str(v) for v in levels], axes={str(k): [str(a) for a in v] for k, v in (axes or {}).items()}, frames=self.frames)))
        return _LHTrace()`;


// Embed just the CSS swatches in standalone helpers, without pulling in chart theming.
const swatches = `{"blue": "light-dark(#1D4ED8,#60A5FA)", "pink": "light-dark(#BE185D,#F472B6)", "teal": "light-dark(#0F766E,#2DD4BF)", "gold": "light-dark(#854D0E,#FBBF24)", "purple": "light-dark(#7E22CE,#C084FC)", "orange": "light-dark(#C2410C,#FB923C)", "lime": "light-dark(#3F6212,#A3E635)", "red": "light-dark(#B91C1C,#FCA5A5)"}`;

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
        for name in ("blue", "pink", "teal", "gold", "purple", "orange", "lime", "red"):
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
                fill(layout.title.font, size=15)
            fill(layout.font, family="system-ui, sans-serif", size=13, color=p["fg"])
            fill(layout.transition, duration=0)
            fill(layout.hoverlabel, bgcolor=p["deck"], bordercolor=p["outline"], namelength=-1)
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
                    fill(axis.tickfont, size=12)
                    fill(axis.title.font, size=13)
            axes = (*fig.select_xaxes(), *fig.select_yaxes())
            for ax in axes:
                if getattr(ax, "type", None) == "log" and getattr(ax, "dtick", None) is None:
                    ax.dtick = 1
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
                if axis.type in (None, "linear", "log") and axis.tickformat is None and axis.tickprefix is None and axis.ticksuffix is None:
                    fill(axis, hoverformat=".4~g")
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
  lh_metrics: `    def lh_metrics(*items, divider=None):
        from html import escape
        import marimo as mo
        if len(items) == 1 and (not isinstance(items[0], tuple) or not items[0] or isinstance(items[0][0], tuple)):
            items = items[0]
        swatches = ${swatches}
        rows = []
        for item in items:
            raw = list(item)
            color = raw.pop() if len(raw) >= 5 and isinstance(raw[-1], str) and raw[-1] in swatches else None
            if isinstance(raw[1], float):
                raw[1] = f"{raw[1]:.2f}"
            label, value, *details = (escape(str(field)) for field in raw)
            dot = f'<span aria-hidden="true" style="display:inline-block;width:0.45rem;height:0.45rem;border-radius:50%;background:{swatches[color]};margin-inline-end:0.35rem;vertical-align:middle"></span>' if color else ""
            unit = f' <span style="font-size:0.96rem;font-weight:400;opacity:0.74">{details[0]}</span>' if details and details[0] else ""
            note = f'<span style="display:block;font-size:0.84rem;font-weight:400;opacity:0.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="{details[1]}">{details[1]}</span>' if len(details) > 1 and details[1] else ""
            rows.append(
                '<div style="min-width:0;overflow-wrap:anywhere">'
                f'<dt style="font-size:0.88rem;opacity:0.78;font-weight:500">{dot}{label}</dt>'
                '<dd style="margin:0;font-size:1.58rem;line-height:1.25;font-weight:600;font-variant-numeric:tabular-nums">'
                f'{value}{unit}{note}</dd></div>')
        gap = "1.25rem"
        if len(rows) == 1:
            columns = "minmax(0, max-content)"
        elif len(rows) == 2:
            columns = "repeat(auto-fit, minmax(min(100%, 10rem), max-content))"
            gap = "clamp(2rem, 6vw, 4.5rem)"
        else:
            # Four readings sit in one row or two by two, three in one row or stacked: never a lone leftover.
            column = {4: "clamp(25% - 1rem, (36rem - 100%) * 999, 50% - 0.7rem)", 3: "clamp(33% - 1rem, (24rem - 100%) * 999, 100%)"}.get(len(rows), "min(100%, 9.5rem)")
            columns = f"repeat(auto-fit,minmax({column}, 1fr))"
        rule = "0" if divider is False else ("1px solid color-mix(in srgb, currentColor 16%, transparent)" if divider is True else "var(--lh-metrics-rule, 1px solid color-mix(in srgb, currentColor 16%, transparent))")
        pt = "0" if divider is False else ("0.75rem" if divider is True else "var(--lh-metrics-pt, 0.75rem)")
        return mo.Html(
            f'<dl data-lh-metrics="1" style="display:grid;grid-template-columns:{columns};'
            f'gap:0.75rem {gap};margin:0;padding-top:{pt};'
            f'border-top:{rule}">'
            + "".join(rows) + "</dl>")`,
  lh_table: `    def lh_table(data, *, title=None, caption=None, digits=None, highlight=None, **options):
        from html import escape
        from math import isfinite
        from numbers import Real
        import marimo as mo
        def numeric(v):
            return isinstance(v, Real) and not isinstance(v, bool)
        if highlight:
            swatches = ${swatches}
            winners = {}
            for col, rule in highlight.items():
                mode, color = rule if isinstance(rule, tuple) else (rule, "teal")
                if mode not in ("min", "max") or color not in swatches:
                    raise ValueError("highlight expects min or max and an optional palette color")
                values = (row.get(col) for row in data) if isinstance(data, list) else data.get(col, ())
                pick = min if mode == "min" else max
                best = pick((v for v in values if numeric(v) and isfinite(v)), default=None)
                if best is not None:
                    ink = swatches[color]
                    winners[col] = (best, {"backgroundColor": f"color-mix(in srgb, {ink} 12%, transparent)",
                                          "color": f"color-mix(in srgb, {ink} 68%, currentColor)", "fontWeight": "600"})
            custom = options.get("style_cell")
            def style(row, col, value):
                base = custom(row, col, value) if custom else None
                winner = winners.get(col)
                if winner and numeric(value) and value == winner[0]:
                    return base | winner[1] if base else winner[1]
                return base or {}
            if winners:
                options["style_cell"] = style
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
        if digits is not None:
            fmt = dict(options.get("format_mapping") or {})
            justify = dict(options.get("text_justify_columns") or {})
            def _make_fmt(spec):
                if isinstance(spec, int):
                    return lambda v, _n=spec: f"{v:.{_n}f}" if numeric(v) and v == v else ("" if v is None else str(v))
                return lambda v, _s=str(spec): format(v, _s) if numeric(v) and v == v else ("" if v is None else str(v))
            if isinstance(digits, dict):
                for col, spec in digits.items():
                    fmt.setdefault(col, _make_fmt(spec))
                    justify.setdefault(col, "right")
            elif isinstance(digits, int):
                cols = []
                if hasattr(data, "columns") and hasattr(data, "select_dtypes"):
                    cols = list(data.select_dtypes(include="number").columns)
                elif isinstance(data, list) and data and isinstance(data[0], dict):
                    keys = list(dict.fromkeys(k for r in data if isinstance(r, dict) for k in r))
                    cols = [k for k in keys if any(numeric(r.get(k)) for r in data if isinstance(r, dict))]
                elif isinstance(data, dict):
                    cols = [k for k, v in data.items() if isinstance(v, (list, tuple)) and any(map(numeric, v))]
                for col in cols:
                    fmt.setdefault(col, _make_fmt(digits))
                    justify.setdefault(col, "right")
            if fmt:
                options["format_mapping"] = fmt
            if justify:
                options["text_justify_columns"] = justify
        tbl = mo.ui.table(data, **(defaults | options))
        if not title and not caption:
            return tbl
        head = '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:0.75rem;flex-wrap:wrap;margin:0">'
        if title:
            head += f'<strong style="font-size:1.02rem;font-weight:600">{escape(str(title))}</strong>'
        if caption:
            head += f'<span style="font-size:0.86rem;opacity:0.74">{escape(str(caption))}</span>'
        head += "</div>"
        return mo.vstack([mo.Html(head), tbl], gap=0.35)`,
  lh_sparkline: `    def lh_sparkline(values, *, color="blue", width=72, height=20, label=None, ylim=None, total_points=None):
        from html import escape
        import math, marimo as mo
        swatches = ${swatches}
        stroke = swatches.get(color, swatches["blue"])
        vals = [float(v) for v in values if v is not None and math.isfinite(float(v))]
        if not vals:
            return mo.Html('<span aria-label="Empty trend">—</span>')
        w, h, pad = max(24, int(width)), max(12, int(height)), 2.5
        lo, hi = (min(vals), max(vals)) if ylim is None else map(float, ylim)
        if ylim is not None and not (math.isfinite(lo) and math.isfinite(hi) and lo < hi):
            raise ValueError("ylim must be a finite increasing pair")
        if total_points is not None and (type(total_points) is not int or total_points < len(vals)):
            raise ValueError("total_points must be an integer >= the number of values")
        span = (hi - lo) or 1.0
        step = (w - 2 * pad) / max(1, (total_points or len(vals)) - 1)
        start = w / 2 if total_points is None and len(vals) == 1 else pad
        pts = [(start + i * step, h - pad - (min(hi, max(lo, v)) - lo) / span * (h - 2 * pad)) for i, v in enumerate(vals)]
        track = f'<path d="M{pad} {h-pad}H{w-pad}" stroke="currentColor" opacity=".14"/>' if total_points is not None else ""
        poly = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
        lx, ly = pts[-1]
        aria = escape(f"{label + ': ' if label else ''}{vals[0]:.3g} to {vals[-1]:.3g}")
        return mo.Html(
            f'<svg role="img" aria-label="{aria}" viewBox="0 0 {w} {h}" width="{w}" height="{h}" '
            f'style="display:inline-block;vertical-align:middle;overflow:visible">{track}'
            f'<polyline fill="none" stroke="{stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="{poly}"/>'
            f'<circle cx="{lx:.1f}" cy="{ly:.1f}" r="2.2" fill="{stroke}"/></svg>')`,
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
    const helperMap = new Map<string, string>(Object.entries(helpers));
    for (const name of names) {
      const def = helperMap.get(name);
      if (def !== undefined) {
        defs.push(def.replaceAll("_lh_colors", colorKey));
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

