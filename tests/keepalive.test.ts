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
  const delays = new Map<number, number>();
  const saved = new Map<string, string>();
  const win = Object.assign(new EventTarget(), {
    setTimeout(run: () => void, ms = 0) { timers.set(++id, run); delays.set(id, ms); return id; },
    clearTimeout(key: number) { timers.delete(key); delays.delete(key); },
    localStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) },
  });
  const doc: any = { defaultView: win, createElement: () => new El(doc) };
  const body = doc.body = new El(doc, true);
  const add = (parent: El) => { const node = new El(doc); parent.append(node); return node; };
  return { win: win as any, body, add, timers, delays, saved };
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
  assert.deepEqual(p.body.children, [next], "taking the last notebook removes the parking lot");
  assert.equal(p.timers.size, 0);
  assert.equal(takeParked("a", next as any), undefined);
});

test("detached chats release their guards while shared ancestors stay guarded", () => {
  const p = page(), left = p.add(p.body), right = p.add(p.body);
  const a = new AbortController(), b = new AbortController();
  let parked = false;
  beforeRemoval(p.add(left) as unknown as HTMLElement, a.signal, () => {});
  beforeRemoval(p.add(right) as unknown as HTMLElement, b.signal, () => { parked = true; });
  left.remove();
  a.abort();
  assert.equal(Object.hasOwn(left, "removeChild"), false);
  right.remove();
  assert.equal(parked, true);
  b.abort();
  assert.equal(Object.hasOwn(right, "removeChild"), false);
  assert.equal(Object.hasOwn(p.body, "removeChild"), false);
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

test("burst remounts keep up to 8 cards alive, then trim idle parked cards down to 2", () => {
  const p = page();
  const frames = Array.from({ length: 4 }, (_, i) => { const frame = p.add(p.body); park(`b${i}`, frame); return frame; });
  assert.equal(frames.every((_, i) => isParked(`b${i}`)), true, "all 4 cards survive a synchronous remount burst");
  const next = p.add(p.body);
  assert.equal(takeParked("b0", next as any)?.frame, frames[0]);
  assert.equal(takeParked("b1", next as any)?.frame, frames[1]);
  assert.equal(isParked("b2"), true);
  assert.equal(isParked("b3"), true);
  // Park 2 more to trigger deferred trim back down to MAX_PARKED = 2 once idle.
  park("b4", p.add(p.body));
  park("b5", p.add(p.body));
  assert.equal(isParked("b2"), true);
  assert.equal(isParked("b5"), true);
  const trimId = [...p.delays.entries()].find(([, ms]) => ms === 500)![0];
  const runTrim = p.timers.get(trimId)!;
  p.timers.delete(trimId);
  runTrim();
  assert.equal(isParked("b2"), false);
  assert.equal(isParked("b3"), false);
  assert.equal(isParked("b4"), true);
  assert.equal(isParked("b5"), true);
  dropParked();
  assert.equal(p.timers.size, 0);
});

test("without moveBefore the card falls back to a normal reload", () => {
  const p = page(), frame = p.add(p.body);
  const original = El.prototype.moveBefore;
  try { (El.prototype as any).moveBefore = undefined; assert.equal(park("x", frame), false); }
  finally { El.prototype.moveBefore = original; }
  assert.equal(isParked("x"), false);
  assert.deepEqual(p.body.children, [frame]);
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
  finishOpening();
  assert.deepEqual(order, ["newer", "older"]);
  finishOpening();
  finishOpening();
});

test("handoffs keep both slots occupied, skip cancelled requests and admit newest first", () => {
  const live = new AbortController().signal, cancelled = new AbortController();
  const order: string[] = [];
  const request = (name: string) => requestOpening(live, () => order.push(name));
  assert.equal(request("A"), true);
  assert.equal(request("B"), true);
  assert.equal(request("D"), false);
  assert.equal(request("C"), false);
  assert.equal(requestOpening(cancelled.signal, () => order.push("cancelled")), false);
  cancelled.abort();
  finishOpening();
  assert.deepEqual(order, ["C"]);
  assert.equal(request("E"), false);
  finishOpening();
  assert.deepEqual(order, ["C", "E"]);
  assert.equal(request("F"), false);
  finishOpening();
  finishOpening();
  assert.deepEqual(order, ["C", "E", "F", "D"]);
  finishOpening();
  finishOpening();
});

test("the same rounded height and width do not write storage again", () => {
  const p = page();
  let writes = 0;
  p.win.localStorage.setItem = () => { writes++; };
  rememberHeight(p.win, "lesson", 700, 900);
  rememberHeight(p.win, "lesson", 700.4, 899.6);
  assert.equal(writes, 1);
  rememberHeight(p.win, "lesson", 700, 901);
  assert.equal(writes, 2);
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
