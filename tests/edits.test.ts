import assert from "node:assert/strict";
import test from "node:test";
import { applyExactEdit, lineWindow } from "../src/notebook-ops.ts";

test("exact edits reject ambiguous or overlapping anchors and preserve unrelated bytes", () => {
  const code = "# 🧬\r\namount = f'α {x + 3}'\r\n";
  assert.equal(applyExactEdit(code, { before: "x + 3", after: "x - 3" }), code.replace("x + 3", "x - 3"));
  assert.equal(applyExactEdit("a here", { before: "a", after: "$&" }), "$& here");
  assert.equal(applyExactEdit("abba", { before: "bb", after: "" }), "aa");
  for (const [src,before,after] of [["a","","x"],["aaa","aa","x"],["a","b","c"],["a","a","a"]]) {
    assert.throws(() => applyExactEdit(src!,{before,after}));
  }
});
test("read window is bounded, one-based and fails out of range", () => {
  assert.deepEqual(lineWindow("a\nb\nc", 2, 99), {startLine:2,endLine:3,totalLines:3,code:"b\nc"});
  for (const [start,count] of [[0,1],[4,1],[1,201],[NaN,1]]) assert.throws(() => lineWindow("a\nb\nc",start,count));
});
