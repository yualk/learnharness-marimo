import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ChatRecord, PluginBackendContext } from "learnharness-plugin-api";
import { activate } from "../src/backend.ts";
import { DEFAULT_SETTINGS, RPC_OPS, TOOL_NAMES, TOPICS, type RestoreVisualizerResult } from "../src/contract.ts";
import { normalizeNotebookSource } from "../src/helpers.ts";
import { MarimoRuntime } from "../src/marimo-server.ts";
import { extractVisualizerStepsFromChat } from "../src/source/transcript-restore.ts";
import { Store } from "../src/store.ts";
import { first, mountedCard } from "./loading-ui-fixture.ts";

function temp(t: TestContext) {
  const dir = fs.mkdtempSync(join(tmpdir(), "lh-restore-"));
  t.after(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function sampleSyncedChat(): ChatRecord {
  return {
    id: "chat_synced_01",
    title: "RL's Razor",
    createdAt: "2026-12-28T00:00:00Z",
    updatedAt: "2026-12-28T00:05:00Z",
    messages: [
      // Visualizer 1: created via failed draft + visualizerId="draft" edit, then updated to v2 via edit.
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "call_1",
            name: TOOL_NAMES.visualize,
            arguments: {
              title: "Policy Distribution Mass Conservation",
              summary: "Interactive softmax bench",
              code: "# %%\nimport marimo as mo\np = lh_palette()\ncolor = p[\"muted\"]\nmo.md(color)\n",
            },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "call_1",
        toolName: TOOL_NAMES.visualize,
        isError: false,
        details: { stage: "runtime", error: "KeyError: 'muted'" },
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "call_2",
            name: TOOL_NAMES.update,
            arguments: {
              visualizerId: "draft",
              edit: { before: 'color = p["muted"]', after: 'color = p["subtle"]' },
            },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "call_2",
        toolName: TOOL_NAMES.update,
        isError: false,
        details: {
          visualizerId: "98f62cea689f48b4",
          revision: 1,
          title: "Policy Distribution Mass Conservation",
          summary: "Interactive softmax bench",
          routeSlug: "policy-distribution-mass-conservatio-98f62cea689f48b4-v1",
          file: "policy-distribution-mass-conservatio-98f62cea689f48b4-v1.py",
          packages: [],
          sessionId: "chat_synced_01",
          validationMs: 300,
          warnings: [],
        },
      },
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "call_3",
            name: TOOL_NAMES.update,
            arguments: {
              visualizerId: "98f62cea689f48b4",
              expectedRevision: 1,
              title: "Policy Mass Conservation v2",
              edit: { before: 'mo.md(color)', after: 'mo.md(f"color={color}")' },
            },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "call_3",
        toolName: TOOL_NAMES.update,
        isError: false,
        details: {
          visualizerId: "98f62cea689f48b4",
          revision: 2,
          title: "Policy Mass Conservation v2",
          summary: "Interactive softmax bench",
          routeSlug: "policy-distribution-mass-conservatio-98f62cea689f48b4-v2",
          file: "policy-distribution-mass-conservatio-98f62cea689f48b4-v2.py",
          packages: [],
          sessionId: "chat_synced_01",
          validationMs: 250,
          warnings: [],
        },
      },
      // Visualizer 2: direct create requiring an extra package.
      {
        role: "assistant",
        content: [
          {
            type: "toolCall",
            id: "call_4",
            name: TOOL_NAMES.visualize,
            arguments: {
              title: "Simplex View",
              summary: "Drag on simplex",
              packages: ["custom-unapproved-pkg"],
              code: "# %%\nimport marimo as mo\nmo.md('simplex')\n",
            },
          },
        ],
      },
      {
        role: "toolResult",
        toolCallId: "call_4",
        toolName: TOOL_NAMES.visualize,
        isError: false,
        details: {
          visualizerId: "0f59e7010c1848d9",
          revision: 1,
          title: "Simplex View",
          summary: "Drag on simplex",
          routeSlug: "simplex-view-0f59e7010c1848d9-v1",
          file: "simplex-view-0f59e7010c1848d9-v1.py",
          packages: ["custom-unapproved-pkg"],
          sessionId: "chat_synced_01",
          validationMs: 200,
          warnings: [],
        },
      },
    ] as unknown as ChatRecord["messages"],
  };
}

test("extractVisualizerStepsFromChat replays failed draft edits and subsequent revision edits", () => {
  const chat = sampleSyncedChat();
  const steps = extractVisualizerStepsFromChat(chat, "98f62cea689f48b4");
  assert.equal(steps.length, 2);
  assert.equal(steps[0]!.revision, 1);
  assert.equal(steps[0]!.slug, "policy-distribution-mass-conservatio");
  assert.match(steps[0]!.rawCode!, /p\["subtle"\]/);
  assert.doesNotMatch(steps[0]!.rawCode!, /p\["muted"\]/);
  assert.equal(steps[1]!.revision, 2);
  assert.equal(steps[1]!.slug, "policy-distribution-mass-conservatio");
  assert.equal(steps[1]!.rawCode, undefined);
  assert.equal(steps[1]!.edits?.length, 1);
});

test("backend restoreVisualizer replays synced chats, respects trust & package policy, and honors local deletion tombstones", async t => {
  const handlers = new Map<string, (input: unknown) => unknown>();
  const events: Array<{ topic: string; data: unknown }> = [];
  const chat = sampleSyncedChat();
  let cleanup!: () => void | Promise<void>;
  const ctx = {
    dataDirectory: temp(t),
    signal: new AbortController().signal,
    cleanup(fn) { cleanup = fn; },
    registerInstructions() { return () => {}; },
    registerTools() { return () => {}; },
    handle(name, handler) { handlers.set(name, handler); return () => { handlers.delete(name); }; },
    events: { emit(topic: string, data?: unknown) { events.push({ topic, data }); }, on() { return () => {}; } },
    learning: {
      directory: "",
      listSessions: () => [{ id: chat.id, title: chat.title, createdAt: chat.createdAt, updatedAt: chat.updatedAt }] as never[],
      getSession: (sessionId: string) => (sessionId === chat.id ? chat : null),
      graph: () => ({}) as never,
      readGraphFile: () => ({}) as never,
    },
  } satisfies Partial<PluginBackendContext>;

  const normalize = t.mock.method(MarimoRuntime.prototype, "normalizeCode", async (raw: string) => normalizeNotebookSource(raw));
  const dispose = activate(ctx as Partial<PluginBackendContext> as PluginBackendContext);
  try {
    // 1. Trust off: refuses to run Python or restore files.
    await assert.rejects(
      () => handlers.get(RPC_OPS.restoreVisualizer)!({ id: "98f62cea689f48b4", revision: 1, sessionId: chat.id }) as Promise<unknown>,
      /local python is off/i,
    );
    assert.equal(normalize.mock.callCount(), 0);
    assert.deepEqual(new Store(ctx.dataDirectory).listVisualizers(), []);

    // 2. Enable local Python and restore (even without passing sessionId, falling back to listSessions).
    await handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: true } });
    const restored = await handlers.get(RPC_OPS.restoreVisualizer)!({
      id: "98f62cea689f48b4",
      revision: 1,
    }) as RestoreVisualizerResult;
    assert.equal(restored.status, "restored");
    assert.equal(restored.record?.id, "98f62cea689f48b4");
    assert.equal(restored.record?.revision, 2);
    assert.equal(restored.record?.routeSlug, "policy-distribution-mass-conservatio-98f62cea689f48b4-v2");
    const store = new Store(ctx.dataDirectory);
    const v1 = store.readRevisionSource("98f62cea689f48b4", 1);
    const v2 = store.readRevisionSource("98f62cea689f48b4", 2);
    assert.match(v1.code, /p\["subtle"\]/);
    assert.match(v2.code, /f"color=\{color\}"/);
    assert.ok(events.some(e => e.topic === TOPICS.visualizerCreated));

    // 3. Unapproved extra package is blocked before normalization/install.
    await assert.rejects(
      () => handlers.get(RPC_OPS.restoreVisualizer)!({ id: "0f59e7010c1848d9", revision: 1, sessionId: chat.id }) as Promise<unknown>,
      /not approved/i,
    );

    // 4. Unknown ID returns not-found.
    const missing = await handlers.get(RPC_OPS.restoreVisualizer)!({ id: "deadbeef12345678", revision: 1, sessionId: chat.id }) as RestoreVisualizerResult;
    assert.deepEqual(missing, { status: "not-found" });

    // 5. Explicitly deleting the visualizer records a tombstone and blocks re-restoring from the chat.
    await handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: false } });
    await handlers.get(RPC_OPS.deleteVisualizer)!({ id: "98f62cea689f48b4", expectedRevision: 2 });
    const snap = handlers.get(RPC_OPS.getState)!(undefined) as { visualizers: unknown[]; deletedIds: string[] };
    assert.deepEqual(snap.visualizers, []);
    assert.deepEqual(snap.deletedIds, ["98f62cea689f48b4"]);
    await handlers.get(RPC_OPS.updateSettings)!({ patch: { trustLocalPython: true } });
    const blocked = await handlers.get(RPC_OPS.restoreVisualizer)!({ id: "98f62cea689f48b4", revision: 1, sessionId: chat.id }) as RestoreVisualizerResult;
    assert.deepEqual(blocked, { status: "deleted" });
    assert.deepEqual(store.listVisualizers(), []);
  } finally {
    await cleanup();
    await dispose();
  }
});

test("card prompts for local Python before restoring a synced visualizer, then auto-restores when trusted", async t => {
  let opens = 0;
  const card = await mountedCard(false, [], "output-available", false, undefined, () => ++opens);
  t.after(() => card.activation.abort());
  const notice = card.nodes.find(node => node.className === "lh-marimo-notice")!;
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /not stored|isn’t stored/i);
  assert.deepEqual(card.requests.map(r => r.op), [RPC_OPS.getState]);
  assert.equal(card.frames.length, 0);
  const openBtn = card.nodes.find(node => node.className === "lh-marimo-button" && node.textContent === "Open Settings")!;
  openBtn.dispatchEvent(new Event("click"));
  assert.equal(opens, 1);

  // Enabling local Python triggers automatic restore from the synced chat.
  card.emit({ topic: TOPICS.settingsChanged, data: { ...DEFAULT_SETTINGS, revision: 2, trustLocalPython: true } });
  assert.equal(card.requests[1]!.op, RPC_OPS.restoreVisualizer);
  assert.deepEqual(card.requests[1]!.input, { id: first.id, revision: first.revision, sessionId: first.sessionId });
  assert.match(notice.textContent, /restoring/i);

  card.requests[1]!.resolve({ status: "restored", record: first });
  await flush();
  assert.equal(notice.hidden, true);
  assert.equal(card.frames.length, 1);
  assert.equal(card.frames[0]!.title, first.title);
});

test("card shows deleted on not-found restore, and shows Retry on transient restore error", async t => {
  const card = await mountedCard(false, [], "output-available", true);
  t.after(() => card.activation.abort());
  const notice = card.nodes.find(node => node.className === "lh-marimo-notice")!;
  assert.equal(card.requests[1]!.op, RPC_OPS.restoreVisualizer);

  card.requests[1]!.reject(new Error("Package not approved"));
  await flush();
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /Package not approved/);
  const retry = card.nodes.find(node => node.textContent === "Retry")!;
  retry.dispatchEvent(new Event("click"));
  assert.equal(card.requests[2]!.op, RPC_OPS.restoreVisualizer);

  card.requests[2]!.resolve({ status: "not-found" });
  await flush();
  assert.equal(notice.hidden, false);
  assert.equal(notice.textContent, "This visualizer was deleted.");
  assert.equal(card.frames.length, 0);
});
