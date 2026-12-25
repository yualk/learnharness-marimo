import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { buildTeacherInstructions, failureHelp, getWidgetHelp } from "../src/instructions.ts";

for (const preferOverDemo of [true, false]) {
  test(`standing prompt stays within 2500 characters with preferOverDemo=${preferOverDemo}`, () => {
    const prompt = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    assert.ok(prompt.length <= 2500, `prompt grew to ${prompt.length} characters`);
    assert.equal(prompt.includes("ALWAYS call `marimo_visualize`"), preferOverDemo);
  });
}

test("a wrong widget call comes back with that widget's recipe; other failures stay short", () => {
  const code = 'puck = ChartPuck(x=1)\ns = lh_steps()';
  assert.equal(failureHelp("TypeError: ChartPuck() got an unexpected keyword", code), "\n" + getWidgetHelp(["ChartPuck"]));
  assert.equal(failureHelp("TypeError: lh_steps() got an unexpected keyword argument 'x'. Did you mean 'axes'?", code), "");
  assert.equal(failureHelp("ZeroDivisionError: division by zero", code), "");
  for (const name of ["trace", "tree", "backprop", "lh_steps"]) assert.equal(getWidgetHelp([name]), getWidgetHelp(["steps"]));
});
