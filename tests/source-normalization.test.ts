import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { NORMALIZER_PY } from "../src/source/normalizer.ts";
import { normalizeNotebookSource } from "../src/helpers.ts";

function validAfterTwice(raw: string) {
  const { code } = normalizeNotebookSource(raw);
  assert.deepEqual(normalizeNotebookSource(code), { code, normalized: [] });
  const windows = process.platform === "win32";
  const args = [...(windows ? ["-3"] : []), "-I", "-S", "-c", 'import sys; compile(sys.stdin.buffer.read(), "<test>", "exec")'];
  let parse = spawnSync(windows ? "py" : "python3", args, { input: code, encoding: "utf8", windowsHide: true });
  if (windows && (parse.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT")
    parse = spawnSync("python", args.slice(1), { input: code, encoding: "utf8", windowsHide: true });
  assert.equal(parse.status, 0, parse.stderr);
  return code;
}
test("AST preserves unicode, literal defaults, comments, future imports and nested f-string expressions", () => {
  const raw = ['"""µ📚"""', "from __future__ import annotations", "@app.cell(hide_code=(not False))",
    'def _(a="lh_dark",  # café', '      *, z: str = "λ", **kw):',
    '    _label = f"{lh_dark():{2}}"', "    return"].join("\n");
  const code = validAfterTwice(raw);
  assert.ok(code.startsWith('"""µ📚"""\nfrom __future__ import annotations\nimport marimo'));
  assert.ok(code.includes('def _(a="lh_dark",  # café\n      *, z: str = "λ", lh_dark, **kw):'));
  assert.equal(code.match(/def lh_dark\(/g)?.length, 1);
});
test("binding analysis distinguishes references from nested and imported local helpers", () => {
  const raw = `@app.cell
def _():
    from local_module import palette as lh_palette
    _palette = lh_palette
    _local = [lh_plotly for lh_plotly in range(2)]
    def nested(lh_graph_from):
        return lh_graph_from()
    _alias = lh_dark
    return
`;
  const code = validAfterTwice(raw);
  assert.ok(code.includes("def _(lh_dark):\n    from local_module"));
  assert.doesNotMatch(code, /def lh_(palette|graph_from|plotly)\(/);
});
test("literal prose and reversed/parenthesized __main__ guard are not rewritten", () => {
  const raw = '"""example:\n@app.cell\ndef _():\n    lh_palette()\n"""\nimport marimo\napp = marimo.App()\n' +
    '@app.cell\ndef _():\n    obj.lh_dark()\n    return\nif ("__main__" == __name__):\n    app.run()\n';
  assert.deepEqual(normalizeNotebookSource(raw), { code: raw, normalized: [] });
});
test("positional-only, variadic and multiline signatures compile; imports stay singular", () => {
  for (const args of ['x=")", /', "*args", "**opts", 'x: str = "λ"', 'x=1, # café\n',
    'kw_val="λ", **kw: int ** kw', '**  # comment after marker\n kw',
    'x: tuple[str, ...] = ("a", "b"), **kw']) {
    const code = validAfterTwice('import marimo, math\n@app.cell\ndef _(' + args + '):\n    f = lambda: lh_dark()\n    return');
    assert.equal(code.match(/^import marimo/gm)?.length, 1);
    assert.equal(code.match(/def lh_dark\(/g)?.length, 1);
  }
});
test("syntax errors are not guessed and normalizer does not execute notebook statements", () => {
  const invalid = '@app.cell\ndef _(a="oops):\n    lh_dark()';
  assert.equal(normalizeNotebookSource(invalid).code, invalid);
  const raw = 'raise RuntimeError("never evaluated")\n@app.cell\ndef _():\n    return';
  assert.ok(validAfterTwice(raw).includes('raise RuntimeError("never evaluated")'));
});

test("existing alias/factory apps are never silently replaced", () => {
  for (const [imp,ctor] of [["import marimo as mo", "mo.App"], ["from marimo import App", "App"],
    ["from marimo import App as Notebook", "Notebook"]]) {
    const custom = `app = ${ctor}(width="medium", app_title="MY TITLE")`;
    const code = validAfterTwice(`${imp}\n${custom}\n@app.cell\ndef _():\n    _x = lh_dark\n    return\n`);
    assert.equal(code.match(/^app\s*=/gm)?.length, 1);
    assert.ok(code.startsWith(imp + "\n" + custom + "\n"));
    assert.ok(code.includes("def _(lh_dark):"));
  }
  for (const factory of ["app = make_app()", "from my_runtime import app",
    "if condition:\n    app = configured()\nelse:\n    app = other()",
    "app: object = existing"]) {
    const raw = factory + "\n@app.cell\ndef _():\n    return";
    assert.deepEqual(normalizeNotebookSource(raw), { code: raw, normalized: [] });
  }
});

test("runtime and normalizer use the same exact recognized app, before and after canonicalization", () => {
  const check = NORMALIZER_PY + String.raw`
for imp, ctor in [("import marimo", "marimo.App"), ("import marimo as m", "m.App"), ("from marimo import App as A", "A")]:
    raw = imp + '\napp = ' + ctor + '(width="medium")\n@app.cell\ndef _():\n    return'
    for text in [raw, normalize_source(raw)[0]]:
        matches = _lh_apps(_lh_ast.parse(text))
        assert len(matches) == 1
        assert _lh_ast.get_source_segment(text, matches[0]) == 'app = ' + ctor + '(width="medium")'
raw = "app = factory()\n@app.cell\ndef _():\n    return"
assert not _lh_apps(_lh_ast.parse(raw)) and normalize_source(raw)[0] == raw
`;
  const py = process.platform === "win32" ? "py" : "python3";
  const args = [...(py === "py" ? ["-3"] : []), "-I", "-S", "-c", check];
  let proc = spawnSync(py, args, { encoding: "utf8", windowsHide: true });
  if (py === "py" && (proc.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT")
    proc = spawnSync("python", args.slice(1), { encoding: "utf8", windowsHide: true });
  assert.equal(proc.status, 0, proc.stderr);
});
