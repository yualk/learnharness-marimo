import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  DEFAULT_SETTINGS, VISUALIZER_STORE_VERSION, isValidRouteSlug, isValidVisualizerId,
  normalizePackageList, parseSettings, parseSettingsPatch, slugifyTitle, stripBom,
  type PluginSettings, type VisualizerRecord, type VisualizerWithSource,
} from "./contract.ts";

type Draft = Pick<VisualizerWithSource, "title" | "summary" | "code" | "packages" | "sessionId">;

function renameWithRetry(tmp: string, file: string) {
  for (let attempt = 0; ; attempt++) {
    try { return fs.renameSync(tmp, file); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || attempt >= 3 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5 << attempt);
    }
  }
}

function rollback(file: string) {
  try { fs.rmSync(file, { force: true }); }
  catch (error) { console.warn("Could not remove uncommitted file", file, error); }
}

function writeAtomic(file: string, content: string) {
  const tmp = `${file}.tmp-${randomUUID()}`;
  try {
    fs.writeFileSync(tmp, content, { flag: "wx", flush: true });
    renameWithRetry(tmp, file);
  } catch (error) {
    rollback(tmp);
    throw error;
  }
}

function writeJson(file: string, value: unknown) {
  writeAtomic(file, JSON.stringify(value, null, 2));
}

function readJson(file: string): unknown {
  return JSON.parse(stripBom(fs.readFileSync(file, "utf8")));
}

export class Store {
  private readonly settingsFile: string;
  private readonly indexFile: string;
  readonly notebooks: string;

  constructor(dataDirectory: string) {
    this.settingsFile = join(dataDirectory, "settings.json");
    this.indexFile = join(dataDirectory, "visualizers.json");
    this.notebooks = resolve(dataDirectory, "notebooks");
    fs.mkdirSync(this.notebooks, { recursive: true });
    this.checkDirectory();
  }

  private checkDirectory() {
    if (!fs.lstatSync(this.notebooks).isDirectory()) throw new Error("Unsafe notebooks directory");
  }

  private notebookPath(file: string) {
    this.checkDirectory();
    const path = resolve(this.notebooks, file);
    if (!file.endsWith(".py") || !isValidRouteSlug(file.slice(0, -3)) || dirname(path) !== this.notebooks ||
        fs.lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error("Unsafe notebook path");
    }
    return path;
  }

  loadSettings(): PluginSettings {
    if (!fs.existsSync(this.settingsFile)) return { ...DEFAULT_SETTINGS };
    const raw = readJson(this.settingsFile);
    const settings = parseSettings(raw);
    parseSettingsPatch(raw);
    if ((raw as PluginSettings).revision !== settings.revision) throw new Error("Invalid settings revision");
    return settings;
  }

  saveSettings(patch: unknown): PluginSettings {
    const previous = this.loadSettings();
    const next = { ...previous, ...parseSettingsPatch(patch), revision: previous.revision + 1 };
    writeJson(this.settingsFile, next);
    return next;
  }

  listVisualizers(): VisualizerRecord[] {
    if (!fs.existsSync(this.indexFile)) return [];
    const index = readJson(this.indexFile) as { version: number; items: VisualizerRecord[] };
    if (index?.version !== VISUALIZER_STORE_VERSION || !Array.isArray(index.items)) {
      throw new Error("Invalid or unsupported visualizer store");
    }
    const ids = new Set<string>();
    for (const item of index.items) {
      if (!isValidVisualizerId(item?.id) || ids.has(item.id) || !Number.isSafeInteger(item.revision) || item.revision < 1 ||
          typeof item.title !== "string" || typeof item.summary !== "string" || typeof item.slug !== "string" ||
          typeof item.createdAt !== "string" || typeof item.updatedAt !== "string" ||
          !(item.sessionId === null || typeof item.sessionId === "string") || !Array.isArray(item.packages) ||
          !isValidRouteSlug(item.routeSlug) || item.routeSlug !== `${item.slug}-${item.id}-v${item.revision}` ||
          item.file !== `${item.routeSlug}.py`) throw new Error("Invalid visualizer record or unsafe notebook path");
      normalizePackageList(item.packages);
      ids.add(item.id);
    }
    return index.items;
  }

  getVisualizer(id: string, items = this.listVisualizers()): VisualizerRecord {
    if (!isValidVisualizerId(id)) throw new Error("Invalid visualizer ID");
    const item = items.find(record => record.id === id);
    if (!item) throw new Error(`Visualizer not found: ${id}`);
    return item;
  }

  getVisualizerWithSource(id: string): VisualizerWithSource {
    const item = this.getVisualizer(id);
    return { ...item, code: fs.readFileSync(this.notebookPath(item.file), "utf8") };
  }

  createVisualizer(draft: Draft) {
    return this.persist(this.listVisualizers(), draft);
  }

  updateVisualizer(id: string, patch: Partial<Omit<Draft, "sessionId">> & { code: string }) {
    const items = this.listVisualizers();
    const old = this.getVisualizer(id, items);
    return this.persist(items, { ...old, ...patch }, old);
  }

  private persist(items: VisualizerRecord[], draft: Draft, old?: VisualizerRecord) {
    const id = old?.id ?? randomUUID().replaceAll("-", "").slice(0, 16);
    const revision = (old?.revision ?? 0) + 1;
    const slug = old?.slug ?? slugifyTitle(draft.title);
    const routeSlug = `${slug}-${id}-v${revision}`;
    const now = new Date().toISOString();
    const record: VisualizerRecord = {
      id, revision, slug, title: draft.title, summary: draft.summary, sessionId: draft.sessionId,
      packages: normalizePackageList(draft.packages), routeSlug, file: `${routeSlug}.py`,
      createdAt: old?.createdAt ?? now, updatedAt: now,
    };
    const file = this.notebookPath(record.file);
    // Only the index commits a revision; rename replaces an orphan from a crashed write.
    writeAtomic(file, stripBom(draft.code));
    try {
      writeJson(this.indexFile, { version: VISUALIZER_STORE_VERSION, items: [record, ...items.filter(item => item !== old)] });
    } catch (error) {
      rollback(file);
      throw error;
    }
    return record;
  }

  deleteVisualizer(id: string) {
    const items = this.listVisualizers();
    const item = this.getVisualizer(id, items);
    this.checkDirectory();
    const prefix = `${item.slug}-${id}-v`;
    const paths = fs.readdirSync(this.notebooks)
      .filter(file => file.startsWith(prefix) && /^[1-9]\d*\.py$/.test(file.slice(prefix.length)))
      .map(file => this.notebookPath(file));
    writeJson(this.indexFile, { version: VISUALIZER_STORE_VERSION, items: items.filter(record => record !== item) });
    for (const file of paths) {
      try { fs.unlinkSync(file); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Could not remove notebook revision", file, error);
      }
    }
  }
}
