import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginBackendContext, PluginTools } from "learnharness-plugin-api";
import { activate } from "../src/backend.ts";
import { MAX_CODE_BYTES, RPC_OPS, TOOL_NAMES, TOPICS, type ExportResult, type LearnerForkResult } from "../src/contract.ts";
import { exportFilename, marimoToIpynb } from "../src/notebook-ops.ts";
import { MarimoRuntime } from "../src/marimo-server.ts";
import { envPython, writeEnvPointer } from "../src/store.ts";
import { Store } from "../src/store.ts";

const source = `import marimo
__generated_with = "0.25.2"
app = marimo.App(
    width="medium",
)

@app.cell(hide_code=True)
def _():
    import math
    def square(x):
        return x*x
    return (
        math,
        square,
    )

@app.cell
def _(
    math,
    square,
):
    math.sqrt(square(3))
    return

if __name__ == "__main__":
    app.run()
`;
const lesson = { title: "Squares", summary: "Explore powers", code: source, sessionId: "chat", packages: [] };

test("nbformat 4.5 keeps imports, definitions and nested returns but removes marimo wrappers", () => {
  const notebook = JSON.parse(marimoToIpynb(source, lesson.title));
  assert.equal(notebook.nbformat, 4);
  assert.equal(notebook.nbformat_minor, 5);
  assert.equal(notebook.metadata.kernelspec.name, "python3");
  assert.equal(notebook.metadata.title, lesson.title);
  assert.notEqual(notebook.cells[0].id, notebook.cells[1].id);
  assert.deepEqual(notebook.cells.map((cell: { source: string[] }) => cell.source.join("")),
    ["import math\ndef square(x):\n    return x*x", "math.sqrt(square(3))"]);
});

test("percent scripts preserve apparent boundaries inside strings, Unicode and CRLF", () => {
  const script = '\ufeff# %%\r\nx = """π\r\n# %%\r\n@app.cell\r\n"""\r\n# %% next\r\nprint(x)';
  const { cells } = JSON.parse(marimoToIpynb(script));
  assert.deepEqual(cells.map((cell: { source: string[] }) => cell.source.join("")), ['x = """π\n# %%\n@app.cell\n"""', 'print(x)']);
  assert.deepEqual(JSON.parse(marimoToIpynb("# %%\n")).cells, []);
  assert.throws(() => exportFilename("../lesson.py", "py"), /filename/);
  assert.equal(exportFilename("lesson-v1.py", "html-wasm"), "lesson-v1.wasm.html");
  assert.equal(exportFilename("lesson-v1.py", "html-static"), "lesson-v1.html");
});

function temp(t: TestContext) {
  const dir = fs.mkdtempSync(join(tmpdir(), "lh-fork-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

function setup(t: TestContext) {
  const dataDirectory = temp(t), store = new Store(dataDirectory), base = store.createVisualizer(lesson);
  const handlers = new Map<string, (input: unknown) => unknown>(), events: string[] = [];
  let tools!: PluginTools;
  const ctx = {
    dataDirectory, signal: new AbortController().signal, cleanup() {},
    registerInstructions() { return () => {}; },
    registerTools(value) { tools = value; return () => {}; },
    handle(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
    events: { emit(topic: string) { events.push(topic); }, on() { return () => {}; } },
  } satisfies Partial<PluginBackendContext>;
  const dispose = activate(ctx as Partial<PluginBackendContext> as PluginBackendContext);
  t.after(dispose);
  const available = tools.create({ chatId: "chat", agent: "teacher" });
  return { store, base, events,
    invoke: (name: string, args: object) => available.find(tool => tool.name === name)!.execute("call", args),
    enable: () => handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: true } }),
    run: (args: object) => handlers.get(RPC_OPS.runLearnerFork)!({ id: base.id, expectedRevision: 1, ...args }) as Promise<LearnerForkResult>,
    download: (format: unknown, expectedRevision?: number) => handlers.get(RPC_OPS.exportVisualizer)!({ id: base.id, expectedRevision, format }) as Promise<ExportResult>,
  };
}

test("offline RPC exports the requested revision; execution and HTML need trust", async t => {
  const { store, base, download, run } = setup(t);
  store.updateVisualizer(base.id, { code: "print(2)" }, 1);
  const py = await download("py", 1);
  assert.equal(py.content, source);
  assert.equal(py.filename, base.file);
  assert.equal((await download("py")).content, "print(2)");
  const ipynb = await download("ipynb", 1);
  assert.equal(ipynb.filename, base.routeSlug + ".ipynb");
  assert.equal(JSON.parse(ipynb.content).cells[1].source[0], "math.sqrt(square(3))");
  await assert.rejects(download("py", 3), /revision/i);
  for (const format of ["zip", "constructor", ["py"], null]) await assert.rejects(download(format), /format/);
  for (const format of ["html-static", "html-wasm"]) await assert.rejects(download(format), /local python is off/i);
  await assert.rejects(run({ code: "x=1" }), /local python is off/i);
});

test("learner edits have independent provenance, CAS, teacher draft isolation and maintenance", async t => {
  const { store, base, events, run, enable, invoke } = setup(t);
  await enable();
  t.mock.method(MarimoRuntime.prototype, "normalizeCode", async (raw: string) => {
    if (raw === "x=(") throw new SyntaxError("unclosed parenthesis");
    return { code: raw === "expanded" ? "x".repeat(MAX_CODE_BYTES + 1) : raw, normalized: [] };
  });
  t.mock.method(MarimoRuntime.prototype, "validateCode", async (code: string) => code === "broken"
    ? { ok: false, stage: "runtime", error: "NameError", warnings: ["undefined"], durationMs: 1 }
    : { ok: true, warnings: [], durationMs: 1 });
  await invoke(TOOL_NAMES.visualize, { ...lesson, code: "broken" });
  for (const code of ["", 123, "π".repeat(MAX_CODE_BYTES / 2 + 1), "expanded"]) await assert.rejects(run({ code }), /bytes/);
  for (const args of [{ id: "../x" }, { expectedRevision: 0 }, { expectedRevision: 2 }, { forkId: "?" }]) {
    await assert.rejects(run({ ...args, code: "x=1" }), /revision|ID/i);
  }
  const denied = store.createVisualizer({ ...lesson, packages: ["not-approved"] });
  await assert.rejects(run({ id: denied.id, code: "x=1" }), /not approved/);
  const first = await run({ code: "x=1" });
  assert.equal(first.ok, true);
  assert.equal(events.at(-1), TOPICS.visualizerCreated);
  const forkId = first.visualizerId!;
  const original = store.getVisualizer(forkId);
  assert.equal(original.sessionId, null);
  assert.equal(original.title, base.title);
  assert.deepEqual(original.forkOf, { id: base.id, revision: 1 });
  await assert.rejects(invoke(TOOL_NAMES.read, { visualizerId: forkId }), /not found in this chat/i);
  const edit = { code: "x=2", forkId, expectedForkRevision: 1 };
  await assert.rejects(run({ ...edit, id: denied.id }), /does not belong/);
  await assert.rejects(run({ ...edit, forkId: base.id }), /does not belong/);
  await assert.rejects(run({ ...edit, expectedForkRevision: undefined }), /positive integer/);
  const second = await run(edit);
  assert.ok(second.ok);
  assert.equal(second.revision, 2);
  assert.equal(second.visualizerId, forkId);
  assert.equal(events.at(-1), TOPICS.visualizerUpdated);
  assert.deepEqual(store.getVisualizer(forkId).forkOf, original.forkOf);
  await assert.rejects(run(edit), /stale/i);
  const snapshot = store.listVisualizers();
  assert.deepEqual(await run({ ...edit, expectedForkRevision: 2, code: "broken" }),
    { ok: false, stage: "runtime", error: "NameError", warnings: ["undefined"] });
  assert.deepEqual(await run({ code: "x=(" }), { ok: false, stage: "syntax", error: "unclosed parenthesis", warnings: [] });
  assert.deepEqual(store.listVisualizers(), snapshot);
  assert.deepEqual(store.getVisualizer(base.id), base);
  assert.equal(store.getVisualizerWithSource(forkId).code, "x=2");
  await invoke(TOOL_NAMES.update, { visualizerId: "draft", edit: { before: "broken", after: "fixed" } });
  assert.equal(store.getVisualizerWithSource(store.listVisualizers()[0]!.id).code, "fixed");
  assert.equal(store.pruneRevisions({ keep: 1, quiescent: true }).removed, 1);
  store.deleteVisualizer(forkId, 2);
  assert.equal(store.getVisualizerWithSource(base.id).code, source);
});

const venv = process.env.LH_EXPORT_VENV || resolve(".venv");
test("active-generation marimo exports HTML and removes temporary notebooks", { skip: !fs.existsSync(envPython(venv, "")) }, async t => {
  const dir = temp(t), active = ".venv-g-" + "a".repeat(24);
  fs.symlinkSync(venv, join(dir, active), "junction");
  writeEnvPointer(dir, { active });
  const runtime = new MarimoRuntime(dir);
  t.after(() => runtime.dispose());
  const key = process.platform === "win32" ? "TEMP" : "TMPDIR";
  const old = process.env[key];
  process.env[key] = dir;
  t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  for (const format of ["html-static", "html-wasm"] as const) {
    const start = performance.now();
    const html = await runtime.exportNotebook(source, format, new AbortController().signal);
    t.diagnostic(`${format}: ${Math.round(performance.now() - start)} ms, ${Buffer.byteLength(html)} bytes`);
    assert.match(html, /<html\b/i);
    assert.match(html, /<\/html>/i);
    assert.match(html, /marimo/i);
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith("lh-marimo-export-")), []);
  }
});
