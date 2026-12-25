import assert from "node:assert/strict";
import test from "node:test";
import { beforeRemoval, dropParked, finishOpening, isParked, parkFrame, recallHeight, rememberHeight, requestOpening, takeParked } from "../src/ui-keepalive.ts";

class El extends EventTarget {
  children: El[] = []; parentNode: El | null = null; style: any = { removeProperty(name: string) { delete this[name]; } };
  sent: unknown[] = []; contentWindow = { postMessage: (data: unknown) => this.sent.push(data) }; inert = false;
  constructor(public ownerDocument: any, private root = false) { super(); }
  get isConnected(): boolean { return this.root || !!this.parentNode?.isConnected; }
  setAttribute() {}
  append(node: El) { node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1); this.children.push(node); node.parentNode = this; }
  moveBefore(node: El) { if (!this.isConnected || !node.isConnected) throw new Error("detached"); this.append(node); }
  contains(node: El | null): boolean { for (; node; node = node.parentNode) if (node === this) return true; return false; }
  removeChild(node: El) { this.children.splice(this.children.indexOf(node), 1); node.parentNode = null; return node; }
  remove() { this.parentNode?.removeChild(this); }
  getBoundingClientRect() { return { width: 600, height: 400 }; }
}

function page() {
  const timers = new Map<number, () => void>(); let id = 0;
  const saved = new Map<string, string>();
  const win = Object.assign(new EventTarget(), {
    setTimeout(run: () => void) { timers.set(++id, run); return id; }, clearTimeout(key: number) { timers.delete(key); },
    localStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) },
  });
  const doc: any = { defaultView: win, createElement: () => new El(doc) };
  const body = doc.body = new El(doc, true);
  const add = (parent: El) => { const node = new El(doc); parent.append(node); return node; };
  return { win: win as any, body, add, timers, saved };
}
const origin = "http://127.0.0.1:1";
const park = (key: string, frame: El, ttl = 60) => parkFrame(key, frame as any, origin, 400, ttl);

test("a notebook leaves before its chat is removed and returns to a new card", () => {
  const p = page(), chat = p.add(p.body), card = p.add(chat), frame = p.add(card), abort = new AbortController();
  beforeRemoval(card as any, abort.signal, () => { park("a", frame); });
  p.body.removeChild(p.add(p.body));
  assert.equal(isParked("a"), false, "unrelated removals are ignored");
  p.body.removeChild(chat);
  assert.equal(frame.isConnected, true);
  assert.deepEqual(frame.sent, [{ type: "lh-marimo-parked" }]);
  abort.abort();
  assert.equal(Object.hasOwn(p.body, "removeChild"), false, "the guard is removed with the last card");
  const next = p.add(p.body);
  assert.equal(takeParked("a", next as any)?.height, 400);
  assert.equal(frame.parentNode, next);
  assert.equal(p.timers.size, 0);
  assert.equal(takeParked("a", next as any), undefined);
});

test("kept notebooks expire, stay within the limit and are dropped after a disconnect", () => {
  const p = page();
  const frames = Array.from({ length: 9 }, (_, i) => { const frame = p.add(p.body); park(`k${i}`, frame); return frame; });
  assert.equal(isParked("k0"), false);
  assert.equal(frames[0]!.isConnected, false);
  assert.equal(isParked("k8"), true);
  [...p.timers.values()][0]!();
  assert.equal(isParked("k1"), false);
  p.win.dispatchEvent(Object.assign(new Event("message"), { source: frames[2]!.contentWindow, origin, data: { type: "lh-marimo-disconnected" } }));
  assert.equal(isParked("k2"), false);
  dropParked();
  assert.equal(p.body.children.length, 0);
  assert.equal(p.timers.size, 0);
});

test("without moveBefore the card falls back to a normal reload", () => {
  const p = page(), frame = p.add(p.body);
  const original = El.prototype.moveBefore;
  try { (El.prototype as any).moveBefore = undefined; assert.equal(park("x", frame), false); }
  finally { El.prototype.moveBefore = original; }
  assert.equal(isParked("x"), false);
});

test("at most two notebooks open at once, then the most recent request goes first", () => {
  const live = new AbortController().signal, gone = AbortSignal.abort(), order: string[] = [];
  assert.equal(requestOpening(live, () => {}), true);
  assert.equal(requestOpening(live, () => {}), true);
  assert.equal(requestOpening(live, () => order.push("older")), false);
  assert.equal(requestOpening(live, () => order.push("newer")), false);
  assert.equal(requestOpening(gone, () => order.push("gone")), false);
  finishOpening();
  assert.deepEqual(order, ["newer"]);
});

test("card heights are remembered per width and survive blocked or damaged storage", () => {
  const p = page();
  rememberHeight(p.win, "lesson", 700, 900); rememberHeight(p.win, "lesson", 1200, 640);
  assert.equal(recallHeight(p.win, "lesson", 710), 900);
  assert.equal(recallHeight(p.win, "lesson", 1190), 640);
  assert.equal(recallHeight(p.win, "lesson", 950), undefined);
  assert.equal(recallHeight(p.win, "other", 700), undefined);
  const q = page(); q.saved.set("lh-marimo-heights", "{broken");
  assert.equal(recallHeight(q.win, "lesson", 700), undefined);
  q.win.localStorage.setItem = () => { throw new Error("blocked"); };
  rememberHeight(q.win, "lesson", 700, 500);
  assert.equal(recallHeight(q.win, "lesson", 700), 500);
});
