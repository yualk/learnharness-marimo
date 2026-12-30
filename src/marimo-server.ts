import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import * as fs from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { brotliDecompressSync } from "node:zlib";
import { DEFAULT_ML_PACKAGES, DEFAULT_SETTINGS, MAX_CODE_BYTES, normalizePackageList,
  type PluginSettings, type RuntimeStatus, type ValidationResult } from "./contract.ts";
import { processState, system32, type ActivationLease } from "./storage/claims.ts";
import { childEnvironment, envPython, readEnvPointer, writeEnvPointer, type EnvPointer } from "./runtime/environment.ts";
import { HOST } from "./runtime/host-server.ts";
import { RUNTIME_HELPERS_PY } from "./source/normalizer.ts";

const windows = process.platform === "win32";
let mathArchive: { path: string; size: number; mtimeMs: number; tag: string } | undefined;

/** Resolve offline math assets, unpacking lossless dist/math.br once on ZIP installs. */
export function ensureMathDir(codeDirectory: string, dataDirectory: string): string {
  const direct = join(codeDirectory, "math");
  if (fs.existsSync(join(direct, "mathjax", "tex-mml-svg.js"))) return direct;
  const packedPath = join(codeDirectory, "math.br");
  const stat = fs.statSync(packedPath, { throwIfNoEntry: false });
  if (!stat) return direct;
  const { size, mtimeMs } = stat;
  let packed: Buffer | undefined;
  if (mathArchive?.path !== packedPath || mathArchive.size !== size || mathArchive.mtimeMs !== mtimeMs) {
    packed = fs.readFileSync(packedPath);
    const tag = createHash("sha256").update(packed).digest("hex").slice(0, 16);
    mathArchive = { path: packedPath, size, mtimeMs, tag };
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
    const entries = JSON.parse(raw.subarray(4, 4 + hdrLen).toString("utf8")) as [string, number][];
    let pos = 4 + hdrLen;
    for (const [rel, len] of entries) {
      if (typeof rel !== "string" || typeof len !== "number" || len < 0 || pos + len > raw.length ||
          !/^(?:katex|mathjax)\/[A-Za-z0-9._/-]+\.(?:js|mjs|css)$/.test(rel) || rel.includes("..")) {
        throw new Error(`Invalid math.br entry: ${String(rel)}`);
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
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
}

function canonicalPackage(name: string) {
  return name.trim().toLowerCase().replace(/[-_.]+/g, "-");
}

export type PythonInstaller =
  | { kind: "uv"; executable: string }
  | { kind: "pip"; executable: string; prefixArgs: string[] };

export interface InstallerProbeOptions {
  disableUv?: boolean;
  platform?: NodeJS.Platform;
  probe?: (executable: string, args: string[]) => boolean;
}

function defaultProbe(executable: string, args: string[]) {
  const result = spawnSync(executable, args, { env: childEnvironment(process.env, true), windowsHide: true, stdio: "ignore", timeout: 4000 });
  return !result.error && result.status === 0;
}

export function resolvePythonInstaller(options: InstallerProbeOptions = {}): PythonInstaller | null {
  const isWin = (options.platform ?? process.platform) === "win32";
  const probe = options.probe ?? defaultProbe;

  if (!options.disableUv) {
    const uvName = isWin ? "uv.exe" : "uv";
    const uvCandidates = [
      join(homedir(), ".local", "bin", uvName),
      join(homedir(), ".cargo", "bin", uvName),
    ].filter(candidate => fs.existsSync(candidate));
    uvCandidates.push("uv");
    for (const executable of uvCandidates) {
      if (probe(executable, ["--version"])) return { kind: "uv", executable };
    }
  }

  const pyCandidates: Array<[string, string[]]> = isWin
    ? [["py", ["-3.13"]], ["py", ["-3.12"]], ["py", ["-3.11"]], ["py", ["-3.10"]], ["py", ["-3"]], ["python3", []], ["python", []]]
    : [["python3.13", []], ["python3.12", []], ["python3.11", []], ["python3.10", []], ["python3", []], ["python", []]];
  const check = ["-c", "import sys, venv, importlib.util; raise SystemExit(0 if sys.version_info >= (3, 10) and (importlib.util.find_spec('pip') or importlib.util.find_spec('ensurepip')) else 1)"];
  for (const [executable, prefixArgs] of pyCandidates) {
    if (probe(executable, [...prefixArgs, ...check])) return { kind: "pip", executable, prefixArgs };
  }
  return null;
}

async function freePort() {
  const socket = createServer();
  try {
    socket.listen(38421, "127.0.0.1");
    await once(socket, "listening");
  } catch {
    socket.listen(0, "127.0.0.1");
    await once(socket, "listening");
  }
  const address = socket.address();
  socket.close();
  await once(socket, "close");
  if (!address || typeof address === "string") throw new Error("Failed to allocate a local port");
  return address.port;
}

export function killTree(child: ChildProcess, force: boolean) {
  let status: number | null = null, error: Error | undefined;
  const pid = child.pid;
  if (!pid) return { ok: false, exited: false, status, timedOut: false, error: new Error("Child PID unavailable") };
  try {
    if (windows) {
      const result = spawnSync(join(system32, "taskkill.exe"), ["/PID", String(pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore", timeout: 2500 });
      status = result.status;
      error = result.error;
      if (status !== 0) child.kill("SIGKILL"); // fallback is not a tree-cleanup receipt
    } else {
      process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
      status = 0;
    }
  } catch (cause) { error ??= cause as Error; }
  const timedOut = (error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  const exited = processState(pid) === "dead";
  return { ok: !error && status === 0 && exited, exited, timedOut, status, error };
}

export class MarimoRuntime {
  private env: EnvPointer;
  private suspended = false;
  private uncertainDescendants = false;
  private expectedStop?: ChildProcess;
  private runningGeneration?: string;
  private launchedWith?: Pick<PluginSettings,"includeCode" | "sessionTtlSeconds">;
  private get python() { return envPython(this.directory, this.env.active); }
  private get marker() { return join(this.directory, this.env.active, ".lh-marimo-0.25.2-v2"); }
  private readonly secret = randomBytes(32).toString("hex");
  private server?: ChildProcess;
  private lastVerified = 0;
  private readonly instance = createHash("sha256").update(this.secret).digest("hex");
  private installer?: ChildProcess;
  private disposed = false;
  private queue: Promise<void> = Promise.resolve();
  private starting?: Promise<RuntimeStatus>;
  private state: RuntimeStatus;
  private finalized = false;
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
    this.state.phase = "idle";
    try {
      if (killed) this.activationLease?.verifyChildren();
      this.finalize();
    } catch { this.uncertainDescendants = true; } // retain for verified recovery
  };

  private finalize() {
    if (this.finalized || (this.activationLease && !this.safeToRelease)) return;
    this.activationLease?.();
    this.finalized = true;
    process.off("exit", this.onExit);
  }

  constructor(private readonly directory: string, private readonly onStatusChange?: (status: RuntimeStatus) => void,
    private settings: PluginSettings = DEFAULT_SETTINGS, private readonly installerOptions: InstallerProbeOptions = {},
    private readonly activationLease?: ActivationLease,
    // The plugin's built code directory, which contains the math/ assets.
    private readonly codeDirectory = join(process.cwd(), "dist")) {
    this.env = readEnvPointer(directory);
    const venvReady = fs.existsSync(this.python) && fs.existsSync(this.marker);
    let packageManager: "uv" | "pip" | null = null;
    if (venvReady) {
      try {
        const tag = fs.readFileSync(this.marker, "utf8").trim();
        if (tag === "uv" || tag === "pip") packageManager = tag;
      } catch {
        // Ignore unreadable legacy marker.
      }
    }
    this.state = { phase: "idle", port: null, baseUrl: null, venvReady, packageManager,
      marimoVersion: null, installedPackages: [], ...(this.env.pending ? { pendingPackages: this.env.packages } : {}), progressMessage: null, error: null };
    process.once("exit", this.onExit);
  }

  get status() { return this.state; }
  get stopped() { return !this.server && !this.installer && this.state.phase === "idle"; }
  get safeToRelease() { return this.stopped && !this.uncertainDescendants; }

  private forceStop(child: ChildProcess) {
    if (!child.pid) return;
    this.uncertainDescendants = true; // detached descendants may outlive even a successful tree kill
    killTree(child, true);
  }

  private recordHostExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null) {
    if (child.pid && (this.expectedStop !== child || code !== 73 || signal !== null)) this.uncertainDescendants = true;
    if (this.expectedStop === child) this.expectedStop = undefined;
  }

  private publish(patch: Partial<RuntimeStatus>) {
    this.state = { ...this.state, ...patch };
    this.state.restartRequired = !!this.launchedWith && ["starting","ready"].includes(this.state.phase) &&
      (this.launchedWith.includeCode !== this.settings.includeCode || this.launchedWith.sessionTtlSeconds !== this.settings.sessionTtlSeconds);
    if (!this.disposed) {
      // Notifications are downstream of the transaction; a faulty listener must not undo a committed pointer.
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
      if (signal?.aborted) {
        if (this.state.phase === "bootstrapping") this.publish({ phase: "idle", progressMessage: null });
        return;
      }
      this.publish({ phase: "error", progressMessage: null, error: String(error) });
    });
    return result;
  }

  private recordSpawn(child: ChildProcess, record?: (pid?: number) => void) {
    try { record?.(child.pid); }
    catch (error) {
      child.once("error", () => {}); // ownership recording failed; do not leave the child running
      this.uncertainDescendants = true;
      this.forceStop(child);
      throw error;
    }
  }

  private async runCommand(executable: string, args: string[], label: string, signal?: AbortSignal, exportDir?: string) {
    this.checkAlive();
    signal?.throwIfAborted();
    const spawned = this.activationLease?.beforeSpawn("installer");
    const env = childEnvironment(process.env, !exportDir);
    if (exportDir) {
      Object.assign(env, { PYTHONUTF8: "1", MPLBACKEND: "Agg", PIP_NO_INDEX: "1", DO_NOT_TRACK: "1",
        HF_HUB_OFFLINE: "1", HF_DATASETS_OFFLINE: "1" });
      // Non-executing WASM export uses uv tool run to resolve marimo's pinned Ruff;
      // honor an existing UV_OFFLINE policy without requiring a pre-warmed tool cache.
      if (!args.includes("html-wasm")) env.UV_OFFLINE = "1";
    }
    const child = this.installer = spawn(executable, args, { cwd: exportDir ?? this.directory, windowsHide: true,
      detached: !windows, env, stdio: ["ignore", "pipe", "pipe"] });
    const abort = () => this.forceStop(child);
    signal?.addEventListener("abort", abort, { once: true });
    let tail = "";
    let nextProgress = 0;
    const progress = (data: Buffer) => {
      tail = (tail + data).slice(-2000);
      if (exportDir) return;
      const now = performance.now();
      if (now < nextProgress || signal?.aborted) return;
      nextProgress = now + 150;
      this.publish({ progressMessage: tail.trim().split(/[\r\n]/).at(-1) ?? null });
    };
    if (exportDir) child.stdout.resume();
    else child.stdout.on("data", progress);
    child.stderr.on("data", progress);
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
    // Serialize against environment promotion and reuse the tracked short-lived child slot.
    return this.enqueue(async () => {
      if (!fs.existsSync(this.python)) {
        await this.bootstrap([], signal);
        this.publish({ phase: "idle", progressMessage: null });
      }
      const dir = fs.mkdtempSync(join(tmpdir(), "lh-marimo-export-"));
      try {
        fs.writeFileSync(join(dir, "notebook.py"), source, { flag: "wx", mode: 0o600 });
        const wasm = format === "html-wasm";
        const args = ["-m", "marimo", "export", wasm ? "html-wasm" : "html", "notebook.py", "-o", "out.html",
          ...(wasm ? ["--mode", "run", "--single-file", "--no-execute"] : ["--no-include-code"]), "--no-sandbox"];
        await this.runCommand(this.python, args, "Notebook export", AbortSignal.any([signal, AbortSignal.timeout(30_000)]), dir);
        const output = join(dir, "out.html");
        const stat = fs.lstatSync(output);
        if (!stat.isFile() || !stat.size || stat.size > 15 * 1024 * 1024) throw new Error("Expected an HTML export of at most 15 MiB");
        return fs.readFileSync(output, "utf8");
      } finally {
        await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 });
      }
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
    await this.runCommand(
      python,
      ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", ...packages],
      "pip install",
      signal,
    );
    return "pip" as const;
  }

  private async bootstrap(extra: string[], signal?: AbortSignal) {
    fs.mkdirSync(this.directory, { recursive: true });
    const installer = resolvePythonInstaller(this.installerOptions);
    if (!installer) {
      throw new Error("Neither uv nor Python 3.10+ (with venv) was found on PATH. Install uv (recommended, https://docs.astral.sh/uv/) or Python 3.10+ with pip, then retry.");
    }
    this.publish({
      phase: this.state.phase === "ready" ? "ready" : "bootstrapping",
      packageManager: installer.kind,
      error: null,
      progressMessage: installer.kind === "uv" ? "Preparing Python environment with uv…" : "Preparing Python environment with pip…",
    });
    if (!fs.existsSync(this.python)) {
      if (installer.kind === "uv") {
        try { await this.runCommand(installer.executable, ["venv", "--python", "3.13", join(this.directory, this.env.active)], "uv venv", signal); }
        catch { await this.runCommand(installer.executable, ["venv", join(this.directory, this.env.active)], "uv venv", signal); }
      } else {
        await this.runCommand(installer.executable, [...installer.prefixArgs, "-m", "venv", join(this.directory, this.env.active)], "python -m venv", signal);
      }
    }
    // The embedded linter uses marimo's version-specific internal API.
    const packages = DEFAULT_ML_PACKAGES.map(pkg => pkg === "marimo" ? "marimo==0.25.2" : pkg);
    try {
      await this.installWithPipOrUv([...packages, ...extra], signal, installer);
    } finally {
      if (this.state.phase === "ready") this.publish({ progressMessage: null });
    }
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
      this.publish({ progressMessage: "Staging " + [...names].join(", ") + "…" });
      try { await this.stage([...names], signal); }
      finally { if (this.state.progressMessage !== null) this.publish({ progressMessage: null }); }
      return this.state;
    }, signal);
  }

  // Stage at the permanent path. Moving a venv can break its launch scripts.
  private async stage(names: string[], signal?: AbortSignal) {
    const installer = resolvePythonInstaller(this.installerOptions);
    if (!installer) throw new Error("No usable package manager");
    const name = ".venv-g-" + randomBytes(12).toString("hex");
    const dir = join(this.directory, name), python = envPython(this.directory, name);
    const constraints = join(dir, ".lh-requirements.txt");
    fs.mkdirSync(dir);
    try {
      if (installer.kind === "uv") {
        await this.runCommand(installer.executable, ["venv", "--python", this.python, "--allow-existing", dir], "uv venv", signal);
      } else await this.runCommand(this.python, ["-I", "-m", "venv", dir], "python -m venv", signal);
      const freeze = [
        "from importlib.metadata import distributions",
        "from pathlib import Path",
        "import re,sys",
        "rows=[]",
        "for d in distributions():",
        " n,v=d.metadata['Name'],d.version",
        " if n.lower() in ('pip','wheel','setuptools'): continue",
        " if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]*',n) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.!+_-]*',v): raise ValueError('Unsupported package metadata')",
        " rows.append(n+'=='+v)",
        "Path(sys.argv[1]).write_text(chr(10).join(sorted(rows))+chr(10),encoding='utf-8')",
      ].join("\n");
      await this.runCommand(this.python, ["-I", "-c", freeze, constraints], "Pin active dependencies", signal);
      this.requirePermittedExtras(names);
      await this.installWithPipOrUv(["--only-binary=:all:", "-r", constraints, ...names], signal, installer, python);
      if (installer.kind === "uv") await this.runCommand(installer.executable, ["pip", "check", "--python", python], "uv pip check", signal);
      else await this.runCommand(python, ["-I", "-m", "pip", "check"], "pip check", signal);
      await this.runCommand(python, ["-I","-c","import marimo,uvicorn,starlette,numpy,wigglystuff; from marimo._ast.parse import parse_notebook; from marimo._lint.linter import Linter; assert marimo.__version__=='0.25.2'"],"Verify staged runtime",signal);
      signal?.throwIfAborted();
      this.checkAlive();
      this.requirePermittedExtras(names);
      fs.writeFileSync(join(dir, ".lh-marimo-0.25.2-v2"), installer.kind, {flag:"wx"});
      const next = { ...this.env, pending: name, packages: names };
      writeEnvPointer(this.directory,next);
      this.env = next;
    } catch (error) {
      await this.removeGeneration(name);
      throw error;
    }
    this.publish({pendingPackages:names});
  }

  // Only collect explicitly superseded managed generations. Never scan for directories to remove.
  private async removeGeneration(name: string) {
    if (this.uncertainDescendants || !/^\.venv-g-[a-f0-9]{24}$/.test(name) || this.env.active === name || this.env.pending === name || this.runningGeneration === name) return;
    const dir = join(this.directory, name);
    try {
      const st = await fs.promises.lstat(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("Not a managed directory");
      const activePath = join(this.directory, this.env.active);
      // A redirected active environment must never lose its target, even if it looks like old staging.
      if (fs.existsSync(activePath) && fs.lstatSync(activePath).isSymbolicLink()) throw new Error("Redirected active directory");
      await fs.promises.rm(dir,{recursive:true,force:true,maxRetries:3});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("Marimo left an unused environment on disk:", name);
    }
  }

  private async clearPending() {
    const {active, pending} = this.env;
    if (!pending) return this.state;
    writeEnvPointer(this.directory,{active}); // leave both generations and status intact on failure
    this.env = {active};
    this.publish({pendingPackages:[]});
    await this.removeGeneration(pending); // failure to clean disk must not resurrect the candidate
    return this.state;
  }

  discardStagedPackages() {
    // Filesystem-only maintenance; neither starts Python nor stops live notebooks.
    return this.enqueue(() => this.clearPending(), undefined, true);
  }

  async updateSettings(settings: PluginSettings) {
    this.settings = settings; // synchronous: an uncommitted promotion must see revocations immediately
    if (this.launchedWith) this.publish({});
    if (!this.env.pending || this.packagesPermitted(this.env.packages!)) return;
    await this.enqueue(async () => {
      if (this.env.pending && !this.packagesPermitted(this.env.packages!)) return this.clearPending();
      return this.state;
    }, undefined, true);
  }

  ensureStarted(settings: PluginSettings = this.settings) {
    this.settings = settings;
    if (!this.starting) {
      this.starting = this.enqueue(async () => {
        if (this.server && this.state.phase === "ready") {
          if (performance.now() - this.lastVerified <= 10_000) return this.state;
          const health = await this.healthCheck(this.state.baseUrl!, 1500);
          if (health && this.server) return this.state;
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
      const health = await response.json() as { ok: boolean; packages: string[]; marimoVersion: string };
      if (response.ok && health.ok && response.headers.get("x-lh-instance") === this.instance) {
        this.lastVerified = performance.now();
        return health;
      }
    } catch {
      // A failed probe during startup is expected until uvicorn binds its socket.
    }
  }

  private packagesPermitted(names: readonly string[]) {
    const allowed = new Set([...DEFAULT_ML_PACKAGES, ...this.settings.allowedExtraPackages].map(canonicalPackage));
    return names.every(name => allowed.has(canonicalPackage(name)));
  }

  private requirePermittedExtras(names: readonly string[]) {
    if (!this.packagesPermitted(names)) {
      throw new Error("Staged package no longer approved. The active environment was not replaced.");
    }
  }

  private async start(promotion?: readonly string[], generation = this.env.active) {
    this.checkAlive();
    if (this.server) await this.stop();
    const port = await freePort();
    this.checkAlive();
    if (promotion) this.requirePermittedExtras(promotion);
    const capability = randomBytes(32).toString("hex");
    const baseUrl = `http://127.0.0.1:${port}/r/${capability}`;
    let log = "";
    // Scrub before truncation so a token split across stderr writes cannot
    // survive in the published tail. Consume continuations of redacted paths.
    const credentials = new RegExp(`${capability}|${this.secret}`, "gi");
    const appendLog = (data: string) => {
      log = (log + data).replace(/\/r\/(?:<cap>)?[a-f0-9]+/gi, "/r/<cap>")
        .replace(credentials, "<redacted>").slice(-1800);
    };
    {
      const script = join(this.directory, "_lh_marimo_host.py");
      fs.mkdirSync(join(this.directory, "notebooks"), { recursive: true });
      fs.writeFileSync(join(this.directory, "_lh_runtime_helpers.py"), RUNTIME_HELPERS_PY);
      fs.writeFileSync(script, HOST);
      const launch = {includeCode:this.settings.includeCode, sessionTtlSeconds:this.settings.sessionTtlSeconds};
      this.launchedWith = launch;
      this.publish({ phase: "starting", port, baseUrl: null, progressMessage: "Starting marimo…", error: null });
      const env = childEnvironment(process.env);
      const spawned = this.activationLease?.beforeSpawn("server");
      const mathDir = ensureMathDir(this.codeDirectory, this.directory);
      const child = this.server = spawn(envPython(this.directory, generation), [script, String(port), String(launch.includeCode),
        String(launch.sessionTtlSeconds), mathDir], { cwd: this.directory, windowsHide: true, detached: !windows,
        stdio: ["pipe", "pipe", "pipe"], env: {
          ...env, LH_MARIMO_SECRET: this.secret, LH_MARIMO_CAPABILITY: capability, PYTHONUTF8: "1", MPLBACKEND: "Agg",
          OMP_NUM_THREADS: "1", OPENBLAS_NUM_THREADS: "1", MKL_NUM_THREADS: "1", NUMEXPR_NUM_THREADS: "1",
        } });
      child.stdin.on("error", () => {}); // a stop racing process exit may see EPIPE
      this.runningGeneration = generation;
      child.stderr.setEncoding("utf8").on("data", appendLog);
      child.once("error", error => appendLog(error.message));
      const exited = (code: number | null, signal: NodeJS.Signals | null) => {
        if (this.server !== child) return;
        this.recordHostExit(child, code, signal);
        if (!this.uncertainDescendants) {
          try { spawned?.clear(); }
          catch { this.uncertainDescendants = true; }
        }
        this.server = undefined;
        this.runningGeneration = undefined;
        this.launchedWith = undefined;
        child.stderr.destroy();
        if (this.state.phase !== "idle") this.publish({ phase: "error", port: null, baseUrl: null,
          progressMessage: null, error: log || `Marimo exited (${signal ?? code})` });
      };
      child.once("exit", exited);
      child.once("close", exited);
      this.recordSpawn(child, spawned);
      // Avoid a connection-refused timeout while Python is still importing.
      // The instance-checked health response remains the authority on readiness.
      await new Promise<void>(resolve => {
        const timer = setTimeout(wake, 2500);
        function wake() {
          clearTimeout(timer);
          child.stdout.off("data", wake);
          child.off("close", wake);
          resolve();
        }
        child.stdout.once("data", wake);
        child.once("close", wake);
      });
    }
    const deadline = Date.now() + 25_000;
    const delays = [20, 35, 60];
    let attempt = 0;
    while (Date.now() < deadline && this.server && !this.disposed) {
      const health = await this.healthCheck(baseUrl, 1200);
      if (health && this.server && !this.disposed) {
        if (promotion) {
          this.requirePermittedExtras(promotion);
          const installed = new Set(health.packages.map(canonicalPackage));
          if (promotion.some(name => !installed.has(canonicalPackage(name)))) throw new Error("Staged runtime missing a requested package");
        }
        const ready: RuntimeStatus = { ...this.state, phase: "ready", baseUrl, marimoVersion: health.marimoVersion,
          installedPackages: health.packages, progressMessage: null, error: null };
        return promotion ? ready : this.publish(ready); // do not announce a new live endpoint until pointer commit
      }
      await delay(delays[attempt++] ?? 100);
    }
    await this.stop();
    throw new Error(`Marimo failed to start: ${log}`);
  }

  async normalizeCode(code: string, signal?: AbortSignal): Promise<{ code: string; normalized: string[] }> {
    signal?.throwIfAborted();
    if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) throw new Error("Notebook too large");
    const { baseUrl } = await this.ensureStarted();
    this.checkAlive();
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(baseUrl + "/lh-api/normalize", { method: "POST", redirect: "error",
      body: JSON.stringify({ code }), headers: { "Content-Type": "application/json", "X-LH-Secret": this.secret },
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
    const data = await response.json() as { code?: string; normalized?: string[]; error?: string };
    if (!response.ok || typeof data.code !== "string" || !Array.isArray(data.normalized)) {
      if (response.status === 400) throw new SyntaxError(data.error || "Invalid Python notebook");
      throw new Error(data.error || "Normalization service returned HTTP " + response.status);
    }
    return { code: data.code, normalized: data.normalized };
  }

  async validateCode(code: string, signal?: AbortSignal): Promise<ValidationResult> {
    const start = Date.now();
    try {
      signal?.throwIfAborted();
      const { baseUrl } = await this.ensureStarted();
      this.checkAlive();
      const timeout = AbortSignal.timeout(20_000);
      const response = await fetch(`${baseUrl}/lh-api/validate`, { method: "POST", redirect: "error", body: JSON.stringify({ code }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        headers: { "Content-Type": "application/json", "X-LH-Secret": this.secret } });
      if (!response.ok) throw new Error(`Validation service returned HTTP ${response.status}`);
      return await response.json() as ValidationResult;
    } catch (error) {
      signal?.throwIfAborted();
      return { ok: false, stage: "server", error: String(error), warnings: [], durationMs: Date.now() - start };
    }
  }

  private stopping?: Promise<void>;
  private stop() {
    if (!this.stopping) this.stopping = this.stopOnce().finally(() => { this.stopping = undefined; });
    return this.stopping;
  }

  private async stopOnce() {
    const child = this.server;
    this.publish({ phase: "idle", port: null, baseUrl: null, error: null, progressMessage: null });
    if (!child?.pid) return;
    try {
      const exited = once(child, "exit");
      this.expectedStop = child;
      if (child.stdin?.writable) child.stdin.end("Q");
      if (await Promise.race([exited, delay(5000, null, {ref:false})])) return;
      this.forceStop(child);
      if (!await Promise.race([exited, delay(3000, null, { ref: false })])) {
        throw new Error("Marimo did not exit after forced shutdown");
      }
    } catch (error) {
      this.publish({ phase: "error", error: String(error) });
      throw error;
    }
  }

  restart(settings: PluginSettings) {
    this.settings = settings;
    return this.enqueue(async () => {
      if (this.env.pending) this.requirePermittedExtras(this.env.packages ?? []);
      await this.stop();
      if (!this.env.pending) {
        if (!this.state.venvReady) await this.bootstrap([]);
        return this.start();
      }
      const previous = this.env;
      const next = {active:previous.pending!};
      let ready: RuntimeStatus;
      try {
        ready = await this.start(previous.packages, next.active);
        this.checkAlive();
        this.requirePermittedExtras(previous.packages ?? []);
        writeEnvPointer(this.directory,next);
      } catch (error) {
        if (!this.suspended && !this.disposed) await this.start();
        throw error;
      }
      this.env = next;
      this.publish({...ready,pendingPackages:[]});
      await this.removeGeneration(previous.active);
      return this.state;
    });
  }

  resume() { this.suspended=false; }
  async suspend() {
    this.suspended=true;
    if (this.installer) this.forceStop(this.installer);
    await this.stop();
    await this.queue;
    if (this.server) await this.stop();
  }
  async dispose() {
    this.disposed = true;
    if (this.installer) this.forceStop(this.installer);
    try {
      await this.stop();
      await this.queue;
      this.finalize();
    } catch (error) {
      if (!this.activationLease && !this.server && !this.installer) this.finalize();
      throw error;
    }
  }
}

