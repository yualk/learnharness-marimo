import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS } from "../src/contract.ts";
import { buildTeacherInstructions } from "../src/instructions.ts";

for (const preferOverDemo of [true, false]) {
  test(`standing prompt stays within 1400 characters with preferOverDemo=${preferOverDemo}`, () => {
    const prompt = buildTeacherInstructions({ ...DEFAULT_SETTINGS, preferOverDemo });
    assert.ok(prompt.length <= 1400, `prompt grew to ${prompt.length} characters`);
    assert.equal(prompt.includes("ALWAYS call `marimo_visualize`"), preferOverDemo);
  });
}
