// LearnHarness deletes a chat's DOM when you open another one, and tells plugins only afterwards.
// An iframe restarts when it is deleted or re-inserted, so finished notebooks are moved aside first.
// Element.moveBefore() moves a live iframe without reloading it.

type Movable = ParentNode & { moveBefore?(node: Node, child: Node | null): void };

const MAX_PARKED = 2;
const MAX_BURST = 8;
const TRIM_DELAY_MS = 500;
const MAX_OPENING = 2;

/** Move a live frame; returns false when this browser would have to reload it. */
export function moveFrame(parent: HTMLElement, frame: HTMLIFrameElement) {
  const target = parent as Movable;
  if (typeof target.moveBefore !== "function" || !parent.isConnected || !frame.isConnected) return false;
  try { target.moveBefore(frame, null); return true; }
  catch { return false; }
}

const live = new Map<HTMLElement, () => void>();
const guarded = new Map<Node, number>();

function guard(node: Node) {
  const count = guarded.get(node);
  if (count) { guarded.set(node, count + 1); return true; }
  if (Object.hasOwn(node, "removeChild")) return false;
  const original = node.removeChild;
  guarded.set(node, 1);
  // An own property on these ancestors only. The shared prototype is untouched.
  node.removeChild = function <T extends Node>(this: Node, child: T): T {
    try { for (const [root, park] of [...live]) if (child.contains(root)) park(); }
    catch { /* Removal must still happen; the card then reloads as usual. */ }
    return original.call(this, child) as T;
  };
  return true;
}

/** Call `park` just before any ancestor removes `root` from the page. */
export function beforeRemoval(root: HTMLElement, signal: AbortSignal, park: () => void) {
  if (signal.aborted) return;
  live.set(root, park);
  // The original ancestor chain may already be detached when the host aborts.
  const ancestors: Node[] = [];
  for (let node: Node | null = root.parentNode; node; node = node.parentNode ?? ("host" in node ? (node as ShadowRoot).host : null)) {
    if (guard(node)) ancestors.push(node);
  }
  signal.addEventListener("abort", () => {
    live.delete(root);
    for (const node of ancestors) {
      const count = guarded.get(node)!;
      if (count > 1) guarded.set(node, count - 1);
      else {
        guarded.delete(node);
        Reflect.deleteProperty(node, "removeChild");
      }
    }
  }, { once: true });
}

interface Parked { key: string; frame: HTMLIFrameElement; height: number; stop(): void }
const parked: Parked[] = [];
let lot: HTMLElement | undefined;
let trimTimer: number | undefined;
let trimWin: Window | undefined;

function cancelTrim() {
  if (trimTimer !== undefined) trimWin?.clearTimeout(trimTimer);
  trimTimer = undefined;
  trimWin = undefined;
}

function scheduleTrim(win: Window) {
  if (parked.length <= MAX_PARKED) { cancelTrim(); return; }
  if (trimTimer !== undefined) return;
  trimWin = win;
  trimTimer = win.setTimeout(() => {
    trimTimer = undefined;
    trimWin = undefined;
    while (parked.length > MAX_PARKED) drop(parked[0]!);
  }, TRIM_DELAY_MS);
}

function release(entry: Parked) {
  const index = parked.indexOf(entry);
  if (index < 0) return false;
  parked.splice(index, 1);
  entry.stop();
  if (parked.length <= MAX_PARKED) cancelTrim();
  return true;
}

function removeEmptyLot() {
  if (!parked.length) { cancelTrim(); lot?.remove(); lot = undefined; }
}

function drop(entry: Parked) {
  if (release(entry)) entry.frame.remove();
  removeEmptyLot();
}

export function dropParked() { cancelTrim(); for (const entry of [...parked]) drop(entry); }

/** Keep a finished notebook running off screen for `ttlSeconds`. */
export function parkFrame(key: string, frame: HTMLIFrameElement, origin: string, height: number, ttlSeconds: number) {
  const doc = frame.ownerDocument;
  const win = doc.defaultView!;
  if (!lot?.isConnected) {
    lot = doc.createElement("div");
    lot.inert = true;
    lot.setAttribute("aria-hidden", "true");
    lot.style.cssText = "position:fixed;top:0;left:-20000px;visibility:hidden;pointer-events:none;contain:strict;width:1px;height:1px";
    doc.body.append(lot);
  }
  // Keep the exact size so nothing inside lays out or redraws while it is away.
  const { width, height: tall } = frame.getBoundingClientRect();
  if (!moveFrame(lot, frame)) { removeEmptyLot(); return false; }
  if (width > 0) frame.style.width = `${width}px`;
  if (tall > 0 || height > 0) frame.style.height = `${tall || height}px`;
  frame.style.maxWidth = "none";
  frame.contentWindow?.postMessage({ type: "lh-marimo-parked" }, origin);
  const events = new AbortController();
  const timer = win.setTimeout(() => drop(entry), ttlSeconds * 1000);
  const entry: Parked = { key, frame, height, stop() { win.clearTimeout(timer); events.abort(); } };
  win.addEventListener("message", event => {
    if (event.source === frame.contentWindow && event.origin === origin &&
        (event.data?.type === "lh-marimo-disconnected" || event.data?.type === "lh-marimo-error")) drop(entry);
  }, { signal: events.signal });
  parked.push(entry);
  while (parked.length > MAX_BURST) drop(parked[0]!);
  scheduleTrim(win);
  return true;
}

export const isParked = (key: string) => parked.some(entry => entry.key === key);

/** Move a kept notebook into `stage`. */
export function takeParked(key: string, stage: HTMLElement) {
  const entry = parked.find(item => item.key === key);
  if (!entry || !stage.isConnected) return;
  release(entry);
  const moved = moveFrame(stage, entry.frame);
  removeEmptyLot();
  if (!moved) { entry.frame.remove(); return; }
  for (const name of ["width", "height", "max-width"]) entry.frame.style.removeProperty(name);
  return entry;
}

// Opening every card in a long chat at once makes them all slow. The most recently seen card goes first.
const waiting: { signal: AbortSignal; open: () => void; cancel: () => void }[] = [];
let opening = 0;
export function requestOpening(signal: AbortSignal, open: () => void) {
  if (signal.aborted) return false;
  if (opening < MAX_OPENING) { opening++; return true; }
  const entry = { signal, open, cancel() {
    const index = waiting.indexOf(entry);
    if (index >= 0) waiting.splice(index, 1);
  } };
  waiting.push(entry);
  signal.addEventListener("abort", entry.cancel, { once: true });
  return false;
}
export function finishOpening() {
  while (waiting.length) {
    const next = waiting.pop()!;
    next.signal.removeEventListener("abort", next.cancel);
    // Transfer the occupied slot; the next card does not request it again.
    if (!next.signal.aborted) { next.open(); return; }
  }
  opening = Math.max(0, opening - 1);
}

// Reserving a card's last height keeps the chat still while its notebook loads.
const STORAGE_KEY = "lh-marimo-heights";
const MAX_HEIGHTS = 150;
type Heights = Record<string, [width: number, height: number][]>;
const heightsByWindow = new WeakMap<Window, Heights>();

function readHeights(win: Window): Heights {
  const known = heightsByWindow.get(win);
  if (known) return known;
  const heights: Heights = {};
  heightsByWindow.set(win, heights);
  try {
    const saved: unknown = JSON.parse(win.localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (saved && typeof saved === "object") {
      for (const [slug, sizes] of Object.entries(saved)) {
        if (Array.isArray(sizes) && sizes.every(size => Array.isArray(size) && size.length === 2 && size.every(Number.isFinite))) heights[slug] = sizes;
      }
    }
  } catch { /* Storage can be blocked. Heights then last for this window only. */ }
  return heights;
}

export function recallHeight(win: Window, slug: string, width: number) {
  const best = readHeights(win)[slug]?.reduce<[number, number] | undefined>((a, b) =>
    !a || Math.abs(b[0] - width) < Math.abs(a[0] - width) ? b : a, undefined);
  return best && Math.abs(best[0] - width) <= width * 0.12 ? best[1] : undefined;
}

export function rememberHeight(win: Window, slug: string, width: number, height: number) {
  if (width < 1) return;
  const all = readHeights(win);
  const roundedWidth = Math.round(width), roundedHeight = Math.round(height);
  if (all[slug]?.some(([w, h]) => w === roundedWidth && h === roundedHeight)) return;
  const sizes = (all[slug] ?? []).filter(([w]) => Math.abs(w - width) > 24);
  delete all[slug];
  sizes.push([roundedWidth, roundedHeight]);
  all[slug] = sizes.slice(-4);
  for (const old of Object.keys(all).slice(0, -MAX_HEIGHTS)) delete all[old];
  try { win.localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch { /* See readHeights. */ }
}
