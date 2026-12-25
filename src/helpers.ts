// Offline/test compatibility only; plugin saves normalize inside the existing trusted runtime.
import { spawnSync } from "node:child_process";
import { NORMALIZER_PY } from "./source/normalizer.ts";

export function normalizeNotebookSource(rawCode: string): { code: string; normalized: string[] } {
  // The program travels through stdin: it is longer than a Windows command line allows.
  const driver = "import json, sys\ndata = json.loads(sys.stdin.buffer.read())\nexec(compile(data['program'], '<normalizer>', 'exec'))\n" +
    'code, notices = normalize_source(data["code"])\n' +
    'sys.stdout.buffer.write(_lh_json.dumps({"code":code,"normalized":notices}).encode("ascii"))';
  const interpreters: [string, string[]][] = process.platform === "win32"
    ? [["py", ["-3"]], ["python", []], ["python3", []]] : [["python3", []], ["python", []]];
  for (const [cmd, args] of interpreters) {
    const proc = spawnSync(cmd, [...args, "-I", "-S", "-c", driver], {
      input: JSON.stringify({ program: NORMALIZER_PY, code: rawCode }), encoding: "utf8", maxBuffer: 3_000_000, timeout: 5000, windowsHide: true,
    });
    if ((proc.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") continue;
    if (proc.error) throw proc.error;
    if (proc.status !== 0) throw new Error(proc.stderr.trim().split("\n").at(-1) ?? "Python AST normalization failed");
    return JSON.parse(proc.stdout);
  }
  throw new Error("Python 3.10+ is required for offline notebook normalization");
}
