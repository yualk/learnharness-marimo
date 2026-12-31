import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { brotliDecompressSync } from "node:zlib";
import { Type } from "typebox";
import { Check } from "typebox/value";
import {
  DEFAULT_ML_PACKAGES, DEFAULT_SETTINGS, MAX_CODE_BYTES, ValidationResultSchema,
  errnoCode, isString, normalizePackageList,
  type PluginSettings, type RuntimeStatus, type ValidationResult,
} from "./contract.ts";
import { childEnvironment, envPython, processState, readEnvPointer, system32, writeEnvPointer, type ActivationLease, type EnvPointer } from "./store.ts";
import { HOST, OFFLINE_PY } from "./py-runtime.ts";
import { RUNTIME_HELPERS_PY } from "./py-helpers.ts";

const windows = process.platform === "win32";
const canonicalPackage = (name: string) => name.trim().toLowerCase().replace(/[-_.]+/g, "-");
let mathArchive: { path: string; size: number; mtimeMs: number; tag: string } | undefined;

const MathEntriesSchema = Type.Array(Type.Tuple([Type.String(), Type.Number()]));
const HealthSchema = Type.Object({
  ok: Type.Boolean(), packages: Type.Array(Type.String()), marimoVersion: Type.String(),
  offlinePatchWarnings: Type.Optional(Type.Array(Type.String())),
});
const NormalizeRespSchema = Type.Object({
  code: Type.Optional(Type.String()), normalized: Type.Optional(Type.Array(Type.String())), error: Type.Optional(Type.String()),
});

/** Resolve offline math assets, unpacking lossless dist/math.br once on ZIP installs. */
export function ensureMathDir(codeDirectory: string, dataDirectory: string): string {
  const direct = join(codeDirectory, "math");
  if (fs.existsSync(join(direct, "mathjax", "tex-mml-svg.js"))) return direct;
  const packedPath = join(codeDirectory, "math.br");
  const stat = fs.statSync(packedPath, { throwIfNoEntry: false });
  if (!stat) return direct;
  let packed: Buffer | undefined;
  if (mathArchive?.path !== packedPath || mathArchive.size !== stat.size || mathArchive.mtimeMs !== stat.mtimeMs) {
    packed = fs.readFileSync(packedPath);
    mathArchive = { path: packedPath, size: stat.size, mtimeMs: stat.mtimeMs, tag: createHash("sha256").update(packed).digest("hex").slice(0, 16) };
  }
  const { tag } = mathArchive;
  const target = join(dataDirectory, "_lh_math", tag);
  if (fs.existsSync(join(target, ".ready"))) return target;
  const staging = `${target}.tmp-${randomBytes(4).toString("hex")}`;
  fs.mkdirSync(staging, { recursive: true });
  try {
    if (fs.existsSync(direct)) fs.cpSync(direct, staging, { recursive: true });
    const raw = brotliDecompressSync(packed ?? fs.readFileSync(packedPath));
    if (raw.length < 4) throw new Error("Corrupt math.br header");
    const hdrLen = raw.readUInt32LE(0);
    const entries: [string, number][] | null = JSON.parse(raw.subarray(4, 4 + hdrLen).toString("utf8"));
    if (!Check(MathEntriesSchema, entries)) throw new Error("Invalid math.br manifest");
    let pos = 4 + hdrLen;
    for (const [rel, len] of entries) {
      if (len < 0 || pos + len > raw.length || !/^(?:katex|mathjax)\/[A-Za-z0-9._/-]+\.(?:js|mjs|css)$/.test(rel) || rel.includes("..")) {
        throw new Error(`Invalid math.br entry: ${rel}`);
      }
      const dest = join(staging, ...rel.split("/"));
      fs.mkdirSync(dirname(dest), { recursive: true });
      fs.writeFileSync(dest, raw.subarray(pos, pos + len));
      pos += len;
    }
    fs.writeFileSync(join(staging, ".ready"), tag);
    fs.mkdirSync(dirname(target), { recursive: true });
    try { fs.renameSync(staging, target); }
    catch {
      if (!fs.existsSync(join(target, ".ready"))) throw new Error("Failed to commit unpacked math assets");
      fs.rmSync(staging, { recursive: true, force: true });
    }
    return target;
  } catch (cause) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw cause;
  }
}

export type PythonInstaller =
  | { kind: "uv"; executable: string }
  | { kind: "pip"; executable: string; prefixArgs: string[] };

export interface InstallerProbeOptions {
  disableUv?: boolean | undefined;
  platform?: NodeJS.Platform | undefined;
  probe?: ((executable: string, args: string[]) => boolean) | undefined;
}

function defaultProbe(executable: string, args: string[], timeout = 4000) {
  const result = spawnSync(executable, args, { env: childEnvironment(process.env, true), windowsHide: true, stdio: "ignore", timeout });
  return !result.error && result.status === 0;
}

export function resolvePythonInstaller(options: InstallerProbeOptions = {}): PythonInstaller | null {
  const isWin = (options.platform ?? process.platform) === "win32", probe = options.probe ?? defaultProbe;
  if (!options.disableUv) {
    const uvName = isWin ? "uv.exe" : "uv";
    const candidates = [join(homedir(), ".local", "bin", uvName), join(homedir(), ".cargo", "bin", uvName)].filter(c => fs.existsSync(c));
    candidates.push("uv");
    for (const executable of candidates) if (probe(executable, ["--version"])) return { kind: "uv", executable };
  }
  const pyCandidates: Array<[string, string[]]> = isWin
    ? [["py", ["-3.13"]], ["py", ["-3.12"]], ["py", ["-3.11"]], ["py", ["-3"]], ["python3", []], ["python", []]]
    : [["python3.13", []], ["python3.12", []], ["python3.11", []], ["python3", []], ["python", []]];
  const check = ["-c", "import sys, venv, importlib.util; raise SystemExit(0 if sys.version_info >= (3, 11) and (importlib.util.find_spec('pip') or importlib.util.find_spec('ensurepip')) else 1)"];
  for (const [executable, prefixArgs] of pyCandidates) if (probe(executable, [...prefixArgs, ...check])) return { kind: "pip", executable, prefixArgs };
  return null;
}

async function freePort() {
  const socket = createServer();
  try { socket.listen(38421, "127.0.0.1"); await once(socket, "listening"); }
  catch { socket.listen(0, "127.0.0.1"); await once(socket, "listening"); }
  const address = socket.address();
  socket.close();
  await once(socket, "close");
  if (!address || isString(address)) throw new Error("Failed to allocate a local port");
  return address.port;
}

export function killTree(child: ChildProcess, force: boolean) {
  let status: number | null = null, error: Error | undefined;
  const pid = child.pid;
  if (!pid) return { ok: false, exited: false, status, timedOut: false, error: new Error("Child PID unavailable") };
  try {
    if (windows) {
      const result = spawnSync(join(system32, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", timeout: 2500 });
      status = result.status; error = result.error;
      if (status !== 0) child.kill("SIGKILL");
    } else {
      process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
      status = 0;
    }
  } catch (cause) { error ??= cause instanceof Error ? cause : new Error(String(cause)); }
  const exited = processState(pid) === "dead";
  return { ok: !error && status === 0 && exited, exited, timedOut: errnoCode(error) === "ETIMEDOUT", status, error };
}

export const PINNED_RUNTIME_PACKAGES = { marimo: "marimo==0.25.2", wigglystuff: "wigglystuff==0.6.3" } as const satisfies Record<string, string>;
const pinnedLookup = new Map<string, string>(Object.entries(PINNED_RUNTIME_PACKAGES));
const FREEZE_PY = [
  "from importlib.metadata import distributions; from pathlib import Path; import re, sys",
  "rows = []",
  "for d in distributions():",
  " n, v = d.metadata['Name'], d.version",
  " if n.lower() in ('pip', 'wheel', 'setuptools'): continue",
  " if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*', n) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.!+_-]*', v): raise ValueError('Unsupported package metadata')",
  " rows.append(n + '==' + v)",
  "Path(sys.argv[1]).write_text(chr(10).join(sorted(rows)) + chr(10), encoding='utf-8')",
].join("\n");

type MetaPatch = Partial<Omit<RuntimeStatus, "phase" | "port" | "baseUrl">>;
type StatusUpdate =
  | (MetaPatch & { phase?: undefined; port?: undefined; baseUrl?: undefined })
  | (MetaPatch & { phase: "idle" | "bootstrapping" | "error"; port?: null; baseUrl?: null })
  | (MetaPatch & { phase: "starting"; port: number | null; baseUrl?: null })
  | (MetaPatch & { phase: "ready"; port?: number | null; baseUrl?: string | null });

export class MarimoRuntime {
  private env: EnvPointer;
  private suspended = false;
  private uncertainDescendants = false;
  private expectedStop: ChildProcess | undefined;
  private runningGeneration: string | undefined;
  private launchedWith: Pick<PluginSettings, "includeCode" | "sessionTtlSeconds"> | undefined;
  private get python() { return envPython(this.directory, this.env.active); }
  private get marker() { return join(this.directory, this.env.active, ".lh-marimo-0.25.2-v2"); }
  private readonly secret = randomBytes(32).toString("hex");
  private readonly instance = createHash("sha256").update(this.secret).digest("hex");
  private server: ChildProcess | undefined;
  private installer: ChildProcess | undefined;
  private lastVerified = 0;
  private disposed = false;
  private finalized = false;
  private queue: Promise<void> = Promise.resolve();
  private starting: Promise<RuntimeStatus> | undefined;
  private stopping: Promise<void> | undefined;
  private state: RuntimeStatus;

  private readonly onExit = () => {
    this.disposed = true;
    let killed = false;
    for (const role of ["server", "installer"] as const) {
      const child = this[role];
      if (!child) continue;
      const result = killTree(child, true);
      if (!result.ok) this.uncertainDescendants = true;
      if (result.exited) this[role] = undefined;
      killed = true;
    }
    this.state = { ...this.state, phase: "idle", port: null, baseUrl: null };
    try { if (killed) this.activationLease?.verifyChildren(); this.finalize(); }
    catch { this.uncertainDescendants = true; }
  };

  private finalize() {
    if (this.finalized || (this.activationLease && !this.safeToRelease)) return;
    this.activationLease?.();
    this.finalized = true;
    process.off("exit", this.onExit);
  }

  constructor(
    private readonly directory: string,
    private readonly onStatusChange?: (status: RuntimeStatus) => void,
    private settings: PluginSettings = DEFAULT_SETTINGS,
    private readonly installerOptions: InstallerProbeOptions = {},
    private readonly activationLease?: ActivationLease,
    private readonly codeDirectory = join(process.cwd(), "dist"),
  ) {
    this.env = readEnvPointer(directory);
    const venvReady = fs.existsSync(this.python) && fs.existsSync(this.marker);
    let packageManager: "uv" | "pip" | null = null;
    if (venvReady) {
      try { const tag = fs.readFileSync(this.marker, "utf8").trim(); if (tag === "uv" || tag === "pip") packageManager = tag; }
      catch { /* ignore legacy marker */ }
    }
    this.state = {
      phase: "idle", port: null, baseUrl: null, venvReady, packageManager,
      marimoVersion: null, installedPackages: [], progressMessage: null, error: null,
    };
    if (this.env.pending) this.state.pendingPackages = this.env.packages;
    process.once("exit", this.onExit);
  }

  get status() { return this.state; }
  get stopped() { return !this.server && !this.installer && this.state.phase === "idle"; }
  get safeToRelease() { return this.stopped && !this.uncertainDescendants; }

  private forceStop(child: ChildProcess) {
    if (!child.pid) return;
    this.uncertainDescendants = true;
    killTree(child, true);
  }

  private recordHostExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null) {
    if (child.pid && (this.expectedStop !== child || code !== 73 || signal !== null)) this.uncertainDescendants = true;
    if (this.expectedStop === child) this.expectedStop = undefined;
  }

  private nextState(patch: StatusUpdate): RuntimeStatus {
    const base = { ...this.state, ...patch };
    const phase = patch.phase ?? this.state.phase;
    switch (phase) {
      case "idle":
      case "bootstrapping":
      case "error":
        return { ...base, phase, port: null, baseUrl: null };
      case "starting":
        return { ...base, phase, port: patch.phase === "starting" ? patch.port : this.state.port, baseUrl: null };
      case "ready":
        return { ...base, phase, port: patch.port ?? this.state.port, baseUrl: patch.baseUrl ?? this.state.baseUrl };
    }
  }

  private publish(patch: StatusUpdate) {
    const next = this.nextState(patch);
    next.restartRequired = !!this.launchedWith && (next.phase === "starting" || next.phase === "ready") &&
      (this.launchedWith.includeCode !== this.settings.includeCode || this.launchedWith.sessionTtlSeconds !== this.settings.sessionTtlSeconds);
    this.state = next;
    if (!this.disposed) {
      try { this.onStatusChange?.(this.state); } catch { console.warn("Marimo runtime status notification failed"); }
    }
    return this.state;
  }

  private checkAlive() {
    if (this.disposed) throw new Error("Marimo runtime disposed");
    if (this.suspended) throw new Error("Trusted local Python is disabled");
  }

  private enqueue<T>(action: () => Promise<T>, signal?: AbortSignal, metadataOnly = false) {
    const result = this.queue.then(() => {
      if (metadataOnly) { if (this.disposed) throw new Error("Marimo runtime disposed"); }
      else this.checkAlive();
      signal?.throwIfAborted();
      return action();
    });
    this.queue = result.then(() => {}, error => {
      if (metadataOnly || this.disposed || this.suspended || this.state.phase === "ready") return;
      if (signal?.aborted) { if (this.state.phase === "bootstrapping") this.publish({ phase: "idle", progressMessage: null }); return; }
      this.publish({ phase: "error", progressMessage: null, error: String(error) });
    });
    return result;
  }

  private recordSpawn(child: ChildProcess, record?: (pid?: number) => void) {
    try { record?.(child.pid); }
    catch (cause) { child.once("error", () => {}); this.forceStop(child); throw cause; }
  }

  private async runCommand(executable: string, args: string[], label: string, signal?: AbortSignal, exportDir?: string) {
    this.checkAlive(); signal?.throwIfAborted();
    const spawned = this.activationLease?.beforeSpawn("installer");
    const env = childEnvironment(process.env, !exportDir);
    if (exportDir) {
      Object.assign(env, { PYTHONUTF8: "1", MPLBACKEND: "Agg", PIP_NO_INDEX: "1", DO_NOT_TRACK: "1", HF_HUB_OFFLINE: "1", HF_DATASETS_OFFLINE: "1" });
      if (!args.includes("html-wasm")) env.UV_OFFLINE = "1";
    }
    const child = this.installer = spawn(executable, args, {
      cwd: exportDir ?? this.directory, windowsHide: true, detached: !windows, env, stdio: ["ignore", "pipe", "pipe"],
    });
    const abort = () => this.forceStop(child);
    signal?.addEventListener("abort", abort, { once: true });
    let tail = "", nextProgress = 0;
    const onChunk = (data: Buffer) => {
      tail = (tail + data.toString("utf8")).slice(-2000);
      if (exportDir || signal?.aborted) return;
      const now = performance.now();
      if (now < nextProgress) return;
      nextProgress = now + 150;
      this.publish({ progressMessage: tail.trim().split(/[\r\n]/).at(-1) ?? null });
    };
    if (exportDir) child.stdout.resume(); else child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    try {
      this.recordSpawn(child, spawned);
      const [code, terminationSignal] = await once(child, "close");
      if (terminationSignal) this.uncertainDescendants = true;
      if (!this.uncertainDescendants) spawned?.clear();
      signal?.throwIfAborted();
      if (code !== 0) throw new Error(`${label} failed: ${tail}`);
      this.checkAlive();
    } finally {
      signal?.removeEventListener("abort", abort);
      this.installer = undefined;
    }
  }

  exportNotebook(source: string, format: "html-static" | "html-wasm", signal: AbortSignal): Promise<string> {
    return this.enqueue(async () => {
      if (!this.state.venvReady || !fs.existsSync(this.python)) {
        await this.bootstrap([], signal);
        this.publish({ phase: "idle", progressMessage: null });
      }
      const dir = fs.mkdtempSync(join(tmpdir(), "lh-marimo-export-"));
      try {
        fs.writeFileSync(join(dir, "notebook.py"), source, { flag: "wx", mode: 0o600 });
        let args: string[];
        if (format === "html-wasm") {
          args = ["-m", "marimo", "export", "html-wasm", "notebook.py", "-o", "out.html", "--mode", "run", "--single-file", "--no-execute", "--no-sandbox"];
        } else {
          const runner = join(dir, "_lh_export_offline.py");
          fs.writeFileSync(runner, `${OFFLINE_PY}\nimport runpy, sys\nsys.argv = ["marimo", "export", "html", "notebook.py", "-o", "out.html", "--no-include-code", "--no-sandbox"]\nrunpy.run_module("marimo", run_name="__main__")\n`, { flag: "wx", mode: 0o600 });
          args = [runner];
        }
        await this.runCommand(this.python, args, "Notebook export", AbortSignal.any([signal, AbortSignal.timeout(30_000)]), dir);
        const output = join(dir, "out.html"), stat = fs.lstatSync(output);
        if (!stat.isFile() || !stat.size || stat.size > 15 * 1024 * 1024) throw new Error("Expected an HTML export of at most 15 MiB");
        return fs.readFileSync(output, "utf8");
      } finally { await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }); }
    }, signal);
  }

  private async installWithPipOrUv(packages: string[], signal?: AbortSignal, resolved?: PythonInstaller, python = this.python) {
    const installer = resolved ?? resolvePythonInstaller(this.installerOptions);
    if (installer?.kind === "uv") {
      this.publish({ packageManager: "uv" });
      await this.runCommand(installer.executable, ["pip", "install", "--python", python, ...packages], "uv pip", signal);
      return "uv" as const;
    }
    this.publish({ packageManager: "pip" });
    if (!defaultProbe(python, ["-m", "pip", "--version"])) {
      this.publish({ progressMessage: "Bootstrapping pip inside virtual environment…" });
      await this.runCommand(python, ["-m", "ensurepip", "--upgrade"], "python -m ensurepip", signal);
    }
    await this.runCommand(python, ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", ...packages], "pip install", signal);
    return "pip" as const;
  }

  private isVenvUsable(python = this.python) {
    return fs.existsSync(python) && defaultProbe(python, ["-I", "-c", "import marimo, uvicorn, starlette, wigglystuff; assert marimo.__version__ == '0.25.2'"], 12_000);
  }

  private async bootstrap(extra: string[], signal?: AbortSignal) {
    fs.mkdirSync(this.directory, { recursive: true });
    const installer = resolvePythonInstaller(this.installerOptions);
    if (!installer) throw new Error("Neither uv nor Python 3.11+ (with venv) was found on PATH. Install uv (recommended, https://docs.astral.sh/uv/) or Python 3.11+ with pip, then retry.");
    const msg = `Preparing Python environment with ${installer.kind}…`;
    this.publish(this.state.phase === "ready"
      ? { packageManager: installer.kind, error: null, progressMessage: msg }
      : { phase: "bootstrapping", packageManager: installer.kind, error: null, progressMessage: msg });

    const envDir = join(this.directory, this.env.active);
    const pythonWorks = fs.existsSync(this.python) && defaultProbe(this.python, ["-I", "-c", "import sys"]);
    const needsRepair = pythonWorks && !this.isVenvUsable(this.python);
    if (!pythonWorks) {
      const clearFlag = fs.existsSync(envDir) ? ["--clear"] : [];
      if (installer.kind === "uv") {
        try { await this.runCommand(installer.executable, ["venv", ...clearFlag, "--python", "3.13", envDir], "uv venv", signal); }
        catch { await this.runCommand(installer.executable, ["venv", ...clearFlag, envDir], "uv venv", signal); }
      } else {
        await this.runCommand(installer.executable, [...installer.prefixArgs, "-m", "venv", ...clearFlag, envDir], "python -m venv", signal);
      }
    }
    const packages = [...DEFAULT_ML_PACKAGES.map(pkg => pinnedLookup.get(pkg) ?? pkg), ...extra];
    try {
      await this.installWithPipOrUv(needsRepair ? ["--force-reinstall", "--no-deps", ...packages] : packages, signal, installer);
      if (needsRepair) await this.installWithPipOrUv(packages, signal, installer);
    } finally { if (this.state.phase === "ready") this.publish({ progressMessage: null }); }
    if (!this.isVenvUsable(this.python)) throw new Error("Python environment bootstrap finished, but required packages still failed to import.");
    fs.writeFileSync(this.marker, installer.kind);
    this.publish({ venvReady: true, packageManager: installer.kind, progressMessage: null });
  }

  installPackages(packages: string[], signal?: AbortSignal) {
    const names = new Set(normalizePackageList(packages).map(canonicalPackage));
    if (!names.size) throw new Error("Specify at least one Python package");
    return this.enqueue(async () => {
      this.requirePermittedExtras([...names]);
      if (!this.state.venvReady) await this.bootstrap([], signal);
      if (this.state.phase !== "ready") await this.start();
      signal?.throwIfAborted();
      this.requirePermittedExtras([...names]);
      for (const installed of this.state.installedPackages) names.delete(canonicalPackage(installed));
      if (!names.size) return this.state;
      if (this.env.pending) {
        if ([...names].every(n => this.env.packages!.includes(n))) return this.state;
        throw new Error("A package installation is staged. Restart or discard it in settings before staging more.");
      }
      this.publish({ progressMessage: `Staging ${[...names].join(", ")}…` });
      try { await this.stage([...names], signal); }
      finally { if (this.state.progressMessage !== null) this.publish({ progressMessage: null }); }
      return this.state;
    }, signal);
  }

  private async stage(names: string[], signal?: AbortSignal) {
    const installer = resolvePythonInstaller(this.installerOptions);
    if (!installer) throw new Error("No usable package manager");
    const name = ".venv-g-" + randomBytes(12).toString("hex");
    const dir = join(this.directory, name), python = envPython(this.directory, name), constraints = join(dir, ".lh-requirements.txt");
    fs.mkdirSync(dir);
    try {
      await (installer.kind === "uv"
        ? this.runCommand(installer.executable, ["venv", "--python", this.python, "--allow-existing", dir], "uv venv", signal)
        : this.runCommand(this.python, ["-I", "-m", "venv", dir], "python -m venv", signal));
      await this.runCommand(this.python, ["-I", "-c", FREEZE_PY, constraints], "Pin active dependencies", signal);
      this.requirePermittedExtras(names);
      await this.installWithPipOrUv(["--only-binary=:all:", "-r", constraints, ...names], signal, installer, python);
      await (installer.kind === "uv"
        ? this.runCommand(installer.executable, ["pip", "check", "--python", python], "uv pip check", signal)
        : this.runCommand(python, ["-I", "-m", "pip", "check"], "pip check", signal));
      await this.runCommand(python, ["-I", "-c", "import marimo,uvicorn,starlette,numpy,wigglystuff; from marimo._ast.parse import parse_notebook; from marimo._lint.linter import Linter; assert marimo.__version__=='0.25.2'"], "Verify staged runtime", signal);
      signal?.throwIfAborted(); this.checkAlive(); this.requirePermittedExtras(names);
      fs.writeFileSync(join(dir, ".lh-marimo-0.25.2-v2"), installer.kind, { flag: "wx" });
      const next: EnvPointer = { active: this.env.active, pending: name, packages: names };
      writeEnvPointer(this.directory, next);
      this.env = next;
    } catch (cause) { await this.removeGeneration(name); throw cause; }
    this.publish({ pendingPackages: names });
  }

  private async removeGeneration(name: string) {
    if (this.uncertainDescendants || !/^\.venv-g-[a-f0-9]{24}$/.test(name) || this.env.active === name || this.env.pending === name || this.runningGeneration === name) return;
    const dir = join(this.directory, name);
    try {
      const st = await fs.promises.lstat(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("Not a managed directory");
      const activePath = join(this.directory, this.env.active);
      if (fs.existsSync(activePath) && fs.lstatSync(activePath).isSymbolicLink()) throw new Error("Redirected active directory");
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (cause) { if (errnoCode(cause) !== "ENOENT") console.warn("Marimo left an unused environment on disk:", name); }
  }

  private async clearPending() {
    const { active, pending } = this.env;
    if (!pending) return this.state;
    writeEnvPointer(this.directory, { active });
    this.env = { active };
    this.publish({ pendingPackages: [] });
    await this.removeGeneration(pending);
    return this.state;
  }

  discardStagedPackages() { return this.enqueue(() => this.clearPending(), undefined, true); }

  async updateSettings(settings: PluginSettings) {
    this.settings = settings;
    if (this.launchedWith) this.publish({});
    if (!this.env.pending || this.packagesPermitted(this.env.packages)) return;
    await this.enqueue(async () => (this.env.pending && !this.packagesPermitted(this.env.packages) ? this.clearPending() : this.state), undefined, true);
  }

  ensureStarted(settings: PluginSettings = this.settings) {
    this.settings = settings;
    if (!this.starting) {
      this.starting = this.enqueue(async () => {
        if (this.server && this.state.phase === "ready" && this.state.baseUrl) {
          if (performance.now() - this.lastVerified <= 10_000) return this.state;
          const health = await this.healthCheck(this.state.baseUrl, 1500);
          if (health && this.server) {
            return health.offlinePatchWarnings?.length && JSON.stringify(health.offlinePatchWarnings) !== JSON.stringify(this.state.offlinePatchWarnings)
              ? this.publish({ offlinePatchWarnings: health.offlinePatchWarnings })
              : this.state;
          }
        }
        if (!this.state.venvReady) await this.bootstrap([]);
        return this.start();
      }).finally(() => { this.starting = undefined; });
    }
    return this.starting;
  }

  private async healthCheck(baseUrl: string, timeout: number) {
    try {
      const response = await fetch(`${baseUrl}/lh-api/health`, { signal: AbortSignal.timeout(timeout), redirect: "error" });
      const health = await response.json();
      if (response.ok && Check(HealthSchema, health) && health.ok && response.headers.get("x-lh-instance") === this.instance) {
        this.lastVerified = performance.now();
        return health;
      }
    } catch { /* expected until uvicorn binds */ }
    return undefined;
  }

  private packagesPermitted(names: readonly string[]) {
    const allowed = new Set([...DEFAULT_ML_PACKAGES, ...this.settings.allowedExtraPackages].map(canonicalPackage));
    return names.every(name => allowed.has(canonicalPackage(name)));
  }

  private requirePermittedExtras(names: readonly string[]) {
    if (!this.packagesPermitted(names)) throw new Error("Staged package no longer approved. The active environment was not replaced.");
  }

  private markDamagedVenv(detailSuffix: string): never {
    try { fs.rmSync(this.marker, { force: true }); } catch { /* ignore */ }
    const detail = `Marimo Python environment is damaged or missing required packages. Restart to rebuild it. ${detailSuffix}`.trim();
    this.publish({ phase: "error", venvReady: false, progressMessage: null, error: detail });
    throw new Error(detail);
  }

  private async start(promotion?: readonly string[], generation = this.env.active): Promise<RuntimeStatus> {
    this.checkAlive();
    if (this.server) await this.stop();
    const port = await freePort();
    this.checkAlive();
    if (promotion) this.requirePermittedExtras(promotion);
    const capability = randomBytes(32).toString("hex");
    const baseUrl = `http://127.0.0.1:${port}/r/${capability}`;
    let log = "";
    const credentials = new RegExp(`${capability}|${this.secret}`, "gi");
    const appendLog = (data: string) => {
      log = (log + data).replace(/\/r\/(?:<cap>)?[a-f0-9]+/gi, "/r/<cap>").replace(credentials, "<redacted>").slice(-1800);
    };

    const script = join(this.directory, "_lh_marimo_host.py");
    fs.mkdirSync(join(this.directory, "notebooks"), { recursive: true });
    fs.writeFileSync(join(this.directory, "_lh_runtime_helpers.py"), RUNTIME_HELPERS_PY);
    fs.writeFileSync(script, HOST);
    const launch = { includeCode: this.settings.includeCode, sessionTtlSeconds: this.settings.sessionTtlSeconds };
    this.launchedWith = launch;
    this.publish({ phase: "starting", port, progressMessage: "Starting marimo…", error: null });
    const spawned = this.activationLease?.beforeSpawn("server");
    const mathDir = ensureMathDir(this.codeDirectory, this.directory);

    let child: ChildProcess;
    try {
      child = spawn(envPython(this.directory, generation), [script, String(port), String(launch.includeCode), String(launch.sessionTtlSeconds), mathDir], {
        cwd: this.directory, windowsHide: true, detached: !windows, stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...childEnvironment(process.env), LH_MARIMO_SECRET: this.secret, LH_MARIMO_CAPABILITY: capability, PYTHONUTF8: "1", MPLBACKEND: "Agg",
          OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", NUMEXPR_NUM_THREADS: "1",
        },
      });
    } catch (cause) {
      this.server = undefined; this.launchedWith = undefined;
      if (!promotion && !this.disposed && !this.isVenvUsable(envPython(this.directory, generation))) this.markDamagedVenv(String(cause));
      throw cause;
    }

    this.server = child; this.runningGeneration = generation;
    child.stdin?.on("error", () => {});
    child.stderr?.setEncoding("utf8").on("data", appendLog);
    child.once("error", err => appendLog(err.message));
    const exited = (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.server !== child) return;
      this.recordHostExit(child, code, signal);
      if (!this.uncertainDescendants) { try { spawned?.clear(); } catch { this.uncertainDescendants = true; } }
      this.server = undefined; this.runningGeneration = undefined; this.launchedWith = undefined;
      child.stderr?.destroy();
      if (this.state.phase !== "idle") this.publish({ phase: "error", progressMessage: null, error: log || `Marimo exited (${signal ?? code})` });
    };
    child.once("exit", exited); child.once("close", exited);
    this.recordSpawn(child, spawned);

    await new Promise<void>(resolve => {
      const timer = setTimeout(wake, 2500);
      function wake() { clearTimeout(timer); child.stdout?.off("data", wake); child.off("close", wake); resolve(); }
      child.stdout?.once("data", wake); child.once("close", wake);
    });

    const deadline = Date.now() + 25_000, delays = [20, 35, 60];
    for (let attempt = 0; Date.now() < deadline && this.server && !this.disposed; attempt++) {
      const health = await this.healthCheck(baseUrl, 1200);
      if (health && this.server && !this.disposed) {
        if (promotion) {
          this.requirePermittedExtras(promotion);
          const installed = new Set(health.packages.map(canonicalPackage));
          if (promotion.some(name => !installed.has(canonicalPackage(name)))) throw new Error("Staged runtime missing a requested package");
        }
        const readyPatch: StatusUpdate = {
          phase: "ready", port, baseUrl, marimoVersion: health.marimoVersion,
          installedPackages: health.packages, progressMessage: null, error: null,
        };
        if (health.offlinePatchWarnings?.length) readyPatch.offlinePatchWarnings = health.offlinePatchWarnings;
        else delete this.state.offlinePatchWarnings;
        return promotion ? this.nextState(readyPatch) : this.publish(readyPatch);
      }
      await delay(delays[attempt] ?? 100);
    }
    await this.stop();
    if (!promotion && !this.disposed && !this.isVenvUsable(envPython(this.directory, generation))) this.markDamagedVenv(log);
    throw new Error(`Marimo failed to start: ${log}`);
  }

  private async postApi(endpoint: string, code: string, timeoutMs: number, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const status = await this.ensureStarted();
    this.checkAlive();
    if (!status.baseUrl) throw new Error("Marimo runtime unavailable");
    const timeout = AbortSignal.timeout(timeoutMs);
    return fetch(`${status.baseUrl}/lh-api/${endpoint}`, {
      method: "POST", redirect: "error", body: JSON.stringify({ code }),
      headers: { "Content-Type": "application/json", "X-LH-Secret": this.secret },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
  }

  async normalizeCode(code: string, signal?: AbortSignal): Promise<{ code: string; normalized: string[] }> {
    signal?.throwIfAborted();
    if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) throw new Error("Notebook too large");
    const response = await this.postApi("normalize", code, 15_000, signal);
    const data = await response.json();
    if (!response.ok || !Check(NormalizeRespSchema, data) || data.code === undefined || data.normalized === undefined) {
      const msg = Check(NormalizeRespSchema, data) ? data.error : undefined;
      if (response.status === 400) throw new SyntaxError(msg || "Invalid Python notebook");
      throw new Error(msg || `Normalization service returned HTTP ${response.status}`);
    }
    return { code: data.code, normalized: data.normalized };
  }

  async validateCode(code: string, signal?: AbortSignal): Promise<ValidationResult> {
    const start = Date.now();
    try {
      const response = await this.postApi("validate", code, 20_000, signal);
      if (!response.ok) throw new Error(`Validation service returned HTTP ${response.status}`);
      const data = await response.json();
      if (!Check(ValidationResultSchema, data)) throw new Error("Invalid validation service response");
      return data;
    } catch (cause) {
      signal?.throwIfAborted();
      return { ok: false, stage: "server", error: String(cause), warnings: [], durationMs: Date.now() - start };
    }
  }

  private stop() {
    if (!this.stopping) this.stopping = this.stopOnce().finally(() => { this.stopping = undefined; });
    return this.stopping;
  }

  private async stopOnce() {
    const child = this.server;
    this.publish({ phase: "idle", error: null, progressMessage: null });
    if (!child?.pid) return;
    try {
      const exited = once(child, "exit");
      this.expectedStop = child;
      if (child.stdin?.writable) child.stdin.end("Q");
      if (await Promise.race([exited, delay(5000, null, { ref: false })])) return;
      this.forceStop(child);
      if (!await Promise.race([exited, delay(3000, null, { ref: false })])) throw new Error("Marimo did not exit after forced shutdown");
    } catch (cause) { this.publish({ phase: "error", error: String(cause) }); throw cause; }
  }

  restart(settings: PluginSettings) {
    this.settings = settings;
    return this.enqueue(async () => {
      if (this.env.pending) this.requirePermittedExtras(this.env.packages);
      await this.stop();
      if (!this.env.pending) { if (!this.state.venvReady) await this.bootstrap([]); return this.start(); }
      const previous = this.env, next: EnvPointer = { active: previous.pending };
      let ready: RuntimeStatus;
      try {
        ready = await this.start(previous.packages, next.active);
        this.checkAlive(); this.requirePermittedExtras(previous.packages);
        writeEnvPointer(this.directory, next);
      } catch (cause) { if (!this.suspended && !this.disposed) await this.start(); throw cause; }
      this.env = next;
      if (ready.phase === "ready") {
        const adopted: StatusUpdate = {
          phase: "ready", port: ready.port, baseUrl: ready.baseUrl, marimoVersion: ready.marimoVersion,
          installedPackages: ready.installedPackages, pendingPackages: [], progressMessage: null, error: null,
        };
        if (ready.offlinePatchWarnings?.length) adopted.offlinePatchWarnings = ready.offlinePatchWarnings;
        this.publish(adopted);
      }
      await this.removeGeneration(previous.active);
      return this.state;
    });
  }

  resume() { this.suspended = false; }

  async suspend() {
    this.suspended = true;
    if (this.installer) this.forceStop(this.installer);
    await this.stop();
    await this.queue;
    if (this.server) await this.stop();
  }

  async dispose() {
    this.disposed = true;
    if (this.installer) this.forceStop(this.installer);
    try { await this.stop(); await this.queue; this.finalize(); }
    catch (cause) { if (!this.activationLease && !this.server && !this.installer) this.finalize(); throw cause; }
  }
}
