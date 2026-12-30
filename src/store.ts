import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  DEFAULT_SETTINGS, VISUALIZER_STORE_VERSION, isValidRouteSlug, isValidVisualizerId,
  normalizePackageList, parseSettings, parseSettingsPatch, slugifyTitle, stripBom,
  type PluginSettings, type VisualizerRecord, type VisualizerWithSource,
} from "./contract.ts";

import { renameWithRetry } from "./runtime/environment.ts";
import { activation, writer, lease, liveLeases, type ActivationLease } from "./storage/claims.ts";

type Draft = Pick<VisualizerWithSource, "title" | "summary" | "code" | "packages" | "sessionId" | "forkOf">;
type RestoreRecord = Pick<VisualizerWithSource, "id" | "revision" | "slug" | "title" | "summary" | "packages" | "sessionId" | "routeSlug" | "file" | "code">;

const MAX_DELETED_IDS = 256;

interface StoreIndex {
  version: number;
  items: VisualizerRecord[];
  deletedIds?: string[];
}

function checkProvenance({ id, sessionId, forkOf }: VisualizerRecord) {
  if (forkOf !== undefined && (sessionId !== null || !isValidVisualizerId(forkOf?.id) || forkOf.id === id ||
      !Number.isSafeInteger(forkOf.revision) || forkOf.revision < 1)) throw new Error("Invalid learner fork provenance");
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

  constructor(private readonly dataDirectory: string) {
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
    return writer(this.dataDirectory, () => {
      const previous = this.loadSettings();
      const next = { ...previous, ...parseSettingsPatch(patch), revision: previous.revision + 1 };
      writeJson(this.settingsFile, next);
      return next;
    });
  }

  private readIndex(): { items: VisualizerRecord[]; deletedIds: string[] } {
    if (!fs.existsSync(this.indexFile)) return { items: [], deletedIds: [] };
    const index = readJson(this.indexFile) as StoreIndex;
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
      checkProvenance(item);
      normalizePackageList(item.packages);
      ids.add(item.id);
    }
    const deletedIds: string[] = [];
    if (index.deletedIds !== undefined) {
      if (!Array.isArray(index.deletedIds)) throw new Error("Invalid or unsupported visualizer store");
      const seen = new Set<string>();
      for (const rawId of index.deletedIds) {
        if (!isValidVisualizerId(rawId)) throw new Error("Invalid or unsupported visualizer store");
        if (!seen.has(rawId) && !ids.has(rawId)) {
          seen.add(rawId);
          deletedIds.push(rawId);
        }
      }
    }
    return { items: index.items, deletedIds: deletedIds.slice(-MAX_DELETED_IDS) };
  }

  private writeIndex(items: VisualizerRecord[], deletedIds: string[]) {
    const cleanDeleted = deletedIds.slice(-MAX_DELETED_IDS);
    const payload: StoreIndex = cleanDeleted.length
      ? { version: VISUALIZER_STORE_VERSION, items, deletedIds: cleanDeleted }
      : { version: VISUALIZER_STORE_VERSION, items };
    writeJson(this.indexFile, payload);
  }

  listVisualizers(): VisualizerRecord[] {
    return this.readIndex().items;
  }

  listDeletedIds(): string[] {
    return this.readIndex().deletedIds;
  }

  isDeleted(id: string): boolean {
    return isValidVisualizerId(id) && this.readIndex().deletedIds.includes(id);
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

  /** Never label old source with the current title, summary, or package metadata. */
  readRevisionSource(id: string, revision: number) {
    const item = this.getVisualizer(id);
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > item.revision)
      throw new Error("Invalid or uncommitted notebook revision");
    const routeSlug = `${item.slug}-${id}-v${revision}`, file = `${routeSlug}.py`;
    try { return { id, revision, routeSlug, file, code: fs.readFileSync(this.notebookPath(file), "utf8") }; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new Error("Notebook revision is no longer available");
      throw error;
    }
  }

  acquireActivationLease(): ActivationLease {
    return writer(this.dataDirectory, () => activation(this.dataDirectory));
  }

  leaseRevision(id: string, revision: number): () => void {
    return writer(this.dataDirectory, () => {
      this.readRevisionSource(id, revision);
      return lease(this.dataDirectory, id, revision);
    });
  }

  private checkBase(current: VisualizerRecord, expected?: number) {
    if (expected !== undefined && expected !== current.revision)
      throw new Error(`Visualizer changed: expected revision ${expected}, found ${current.revision}. Read the latest revision and retry.`);
  }

  createVisualizer(draft: Draft) {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex();
      return this.persist(items, deletedIds, draft);
    });
  }

  updateVisualizer(id: string, patch: Partial<Omit<Draft, "sessionId" | "forkOf">> & { code: string }, expectedRevision?: number) {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex(), old = this.getVisualizer(id, items);
      this.checkBase(old, expectedRevision);
      return this.persist(items, deletedIds, { ...old, ...patch, sessionId: old.sessionId, forkOf: old.forkOf }, old);
    });
  }

  /**
   * Restores a visualizer revision reconstructed from a synced chat transcript while preserving its
   * exact original ID, slug, revision, and routeSlug. Refuses locally deleted IDs and never downgrades
   * an already-stored newer head revision.
   */
  restoreVisualizer(restored: RestoreRecord): VisualizerRecord {
    return writer(this.dataDirectory, () => {
      const { items, deletedIds } = this.readIndex();
      if (!isValidVisualizerId(restored.id) || !Number.isSafeInteger(restored.revision) || restored.revision < 1 ||
          typeof restored.slug !== "string" || !restored.slug ||
          !isValidRouteSlug(restored.routeSlug) ||
          restored.routeSlug !== `${restored.slug}-${restored.id}-v${restored.revision}` ||
          restored.file !== `${restored.routeSlug}.py`) {
        throw new Error("Invalid visualizer record or unsafe notebook path");
      }
      if (deletedIds.includes(restored.id)) {
        throw new Error(`Visualizer was explicitly deleted: ${restored.id}`);
      }
      const existing = items.find(item => item.id === restored.id);
      if (existing && existing.slug !== restored.slug) {
        throw new Error("Restored visualizer slug does not match existing record");
      }
      const file = this.notebookPath(restored.file);
      const packages = normalizePackageList(restored.packages);
      const now = new Date().toISOString();
      const record: VisualizerRecord = {
        id: restored.id,
        revision: restored.revision,
        slug: restored.slug,
        title: restored.title,
        summary: restored.summary,
        sessionId: restored.sessionId,
        packages,
        routeSlug: restored.routeSlug,
        file: restored.file,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      // Write the revision notebook file atomically (safe if missing or recovering an older revision).
      writeAtomic(file, stripBom(restored.code));
      // Keep an existing higher revision as head; otherwise promote this restored revision.
      if (existing && existing.revision >= record.revision) {
        return existing;
      }
      try {
        this.writeIndex([record, ...items.filter(item => item !== existing)], deletedIds);
      } catch (error) {
        rollback(file);
        throw error;
      }
      return record;
    });
  }

  /** Maintenance only. The caller must stop every host and prevent new admissions before pruning. */
  pruneRevisions(options: { keep: number; quiescent: boolean }) {
    if (options.quiescent !== true) throw new Error("Stop notebook sessions before pruning revisions");
    if (!Number.isSafeInteger(options.keep) || options.keep < 1) throw new Error("Keep at least one revision");
    return writer(this.dataDirectory, () => {
      const heads = new Map(this.listVisualizers().map(item => [item.id, item]));
      const pinned = liveLeases(this.dataDirectory);
      const result = { removed: 0, retained: 0, errors: 0 };
      this.checkDirectory();
      for (const file of fs.readdirSync(this.notebooks)) {
        const m = /^(.+)-([a-f0-9]{16})-v([1-9]\d*)\.py$/.exec(file);
        const head = m && heads.get(m[2]!);
        if (!m || !head || head.slug !== m[1]) continue;
        const rev = Number(m[3]);
        if (!Number.isSafeInteger(rev)) continue;
        if ((rev <= head.revision && rev > head.revision - options.keep) || pinned.has(`${head.id}:${rev}`)) {
          result.retained++;
          continue;
        }
        try { fs.unlinkSync(this.notebookPath(file)); result.removed++; }
        catch { result.errors++; }
      }
      return result;
    });
  }

  private persist(items: VisualizerRecord[], deletedIds: string[], draft: Draft, old?: VisualizerRecord) {
    const id = old?.id ?? randomUUID().replaceAll("-", "").slice(0, 16);
    const revision = (old?.revision ?? 0) + 1;
    const slug = old?.slug ?? slugifyTitle(draft.title);
    const routeSlug = `${slug}-${id}-v${revision}`;
    const now = new Date().toISOString();
    const record: VisualizerRecord = {
      id, revision, slug, title: draft.title, summary: draft.summary, sessionId: draft.sessionId,
      packages: normalizePackageList(draft.packages), routeSlug, file: `${routeSlug}.py`,
      createdAt: old?.createdAt ?? now, updatedAt: now,
      ...(draft.forkOf !== undefined && { forkOf: draft.forkOf }),
    };
    checkProvenance(record);
    if (!old && record.forkOf) {
      const base = this.getVisualizer(record.forkOf.id, items);
      if (base.forkOf || base.revision < record.forkOf.revision) throw new Error("Invalid learner fork base");
    }
    const file = this.notebookPath(record.file);
    // Only the index commits a revision; rename replaces an orphan from a crashed write.
    writeAtomic(file, stripBom(draft.code));
    try {
      this.writeIndex([record, ...items.filter(item => item !== old)], deletedIds.filter(deleted => deleted !== id));
    } catch (error) {
      rollback(file);
      throw error;
    }
    return record;
  }

  deleteVisualizer(id: string, expectedRevision?: number) {
    return writer(this.dataDirectory, () => this.deleteUnlocked(id, expectedRevision));
  }

  private deleteUnlocked(id: string, expectedRevision?: number) {
    const { items, deletedIds } = this.readIndex();
    const item = this.getVisualizer(id, items);
    this.checkBase(item, expectedRevision);
    if ([...liveLeases(this.dataDirectory)].some(key => key.startsWith(id + ":")))
      throw new Error("Notebook has active revision leases; try again after the sessions close");
    this.checkDirectory();
    const prefix = `${item.slug}-${id}-v`;
    const paths = fs.readdirSync(this.notebooks)
      .filter(file => file.startsWith(prefix) && /^[1-9]\d*\.py$/.test(file.slice(prefix.length)))
      .map(file => this.notebookPath(file));
    const nextDeleted = [...deletedIds.filter(existing => existing !== id), id];
    this.writeIndex(items.filter(record => record !== item), nextDeleted);
    let errors = 0;
    for (const file of paths) {
      try { fs.unlinkSync(file); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          errors++;
          console.warn("Could not remove notebook revision", file, error);
        }
      }
    }
    return { errors };
  }
}
