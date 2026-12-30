import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { PluginBackendContext, PluginTools } from "learnharness-plugin-api";
import { activate } from "../src/backend.ts";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { buildTeacherInstructions, failureHelp, getWidgetHelp } from "../src/instructions.ts";

for (const preferOverDemo of [true, false]) {
  test(`standing prompt stays within 1200 characters with preferOverDemo=${preferOverDemo}`, () => {
    const prompt = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    assert.ok(prompt.length <= 1200, `prompt grew to ${prompt.length} characters`);
    assert.equal(prompt.includes("ALWAYS call `marimo_visualize`"), preferOverDemo);
  });
}

test("five strictly typed teacher tools and standing prompt fit in 2860 characters", async t => {
  const dataDirectory = mkdtempSync(join(tmpdir(), "marimo-cost-"));
  t.after(() => rmSync(dataDirectory, { recursive: true, force: true }));
  let tools!: PluginTools;
  const off = () => {};
  const ctx = {
    dataDirectory, signal: new AbortController().signal, cleanup: off,
    registerInstructions: () => off, registerTools(value) { tools = value; return off; },
    handle: () => off, events: { emit: off, on: () => off },
  } satisfies Partial<PluginBackendContext>;
  const dispose = activate(ctx as Partial<PluginBackendContext> as PluginBackendContext);
  try {
    const definitions = tools.create({ chatId: "lesson", agent: "teacher" });
    assert.equal(definitions.length, 5);
    // Strict provider compatibility: every schema property must declare an explicit JSON Schema type.
    const checkTyped = (schema: Record<string, unknown>, path: string) => {
      assert.equal(typeof schema.type, "string", `missing JSON Schema type at ${path}`);
      if (schema.type === "object" && schema.properties && typeof schema.properties === "object") {
        for (const [k, v] of Object.entries(schema.properties as Record<string, Record<string, unknown>>)) {
          checkTyped(v, `${path}.${k}`);
        }
      } else if (schema.type === "array") {
        checkTyped(schema.items as Record<string, unknown>, `${path}[]`);
      }
    };
    for (const def of definitions) checkTyped(def.parameters as unknown as Record<string, unknown>, def.name);
    const chars = definitions.reduce((sum, { name, label, description, parameters }) =>
      sum + JSON.stringify({ name, label, description, parameters }).length, 0);
    const prompt = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo: true }).length;
    t.diagnostic(`${prompt} standing + ${chars} typed tool characters = ${prompt + chars}`);
    assert.ok(chars <= 1700 && chars + prompt <= 2860, `got ${prompt} + ${chars} = ${prompt + chars}`);
  } finally { await dispose(); }
});

test("palette KeyErrors give keys instead of an unrelated widget recipe", () => {
  const code = 'puck = ChartPuck(x=1)\np = lh_palette()\np["mutde"]';
  assert.equal(failureHelp("KeyError: 'mutde'", code),
    "\nPalette keys: fg, axis, muted, grid, surface, blue, orange, teal, pink, green, gold, purple, lime, red, active, reference, outline, series, scalar.");
  assert.equal(failureHelp("KeyError: 'mutde'. Did you mean 'muted'?", code), "");
  assert.equal(failureHelp("TypeError: ChartPuck()", code), "\n" + getWidgetHelp(["ChartPuck"]));
});

test("a wrong widget call comes back with that widget's recipe; other failures stay short", () => {
  const code = 'puck = ChartPuck(x=1)\ns = lh_steps()';
  assert.equal(failureHelp("TypeError: ChartPuck() got an unexpected keyword", code), "\n" + getWidgetHelp(["ChartPuck"]));
  assert.equal(failureHelp("TypeError: lh_steps() got an unexpected keyword argument 'x'. Did you mean 'axes'?", code), "");
  assert.equal(failureHelp("ZeroDivisionError: division by zero", code), "");
  for (const name of ["trace", "tree", "backprop", "lh_steps"]) assert.equal(getWidgetHelp([name]), getWidgetHelp(["steps"]));
});
