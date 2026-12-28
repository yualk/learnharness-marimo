// Turns plain Python cells ("# %%" between them) into a marimo notebook.
// Everything this writes is something the teacher no longer has to know, spend tokens on or get wrong.
export const ASSEMBLER_PY = String.raw`
import builtins as _lh_builtins
import re as _lh_re
import sys as _lh_sys
_LH_MODULES = {"mo": "import marimo as mo", "np": "import numpy as np", "pd": "import pandas as pd",
    "go": "import plotly.graph_objects as go", "px": "import plotly.express as px", "alt": "import altair as alt",
    "nx": "import networkx as nx", "make_subplots": "from plotly.subplots import make_subplots", "math": "import math"}
_LH_WIDGETS = set("""BezierCurve ChartPuck CircularRangeSlider CircularSlider EdgeDraw FormulaAnimation GridDraw
    HeatmapSelect ParallelCoordinates PlaySlider ScatterWidget SortableList SplineDraw TangleChoice TangleDistribution
    TangleLatex TangleSlider ThreeWidget""".split())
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
                root = f.value if isinstance(f, ast.Attribute) and f.attr == "from_callback" else f
                if isinstance(root, ast.Name) and (root.id in _LH_WIDGETS or root.id in ("lh_board", "lh_compare", "lh_steps", "lh_formula", "lh_lenses", "lh_code_lab")):
                    found[n.targets[0].id] = root.id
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
            root = f.value if isinstance(f, ast.Attribute) and f.attr == "from_callback" else f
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
    if not any("anywidget" in c.src for c in cells):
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
        line = _LH_MODULES.get(name) or ("from wigglystuff import " + name if name in _LH_WIDGETS else "")
        if line:
            imports.append(line)
            bound.add(name)
    if imports:
        cells.insert(0, _LHCell("\n".join(imports)))
    owners = {n for c in cells for n in c.defs if not n.startswith("_")}
    notices.append("assembled_cells")
    return "\n\n".join(_lh_cell_text(sorted((c.refs - set(c.defs)) & owners), c.src, sorted(n for n in set(c.defs) if not n.startswith("_"))) for c in cells)
`;
