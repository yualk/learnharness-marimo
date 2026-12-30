import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants } from "node:zlib";
import { build, transformSync } from "esbuild";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");

try {
  if (fs.lstatSync(output).isSymbolicLink()) {
    throw new Error("Refusing to build into a linked directory.");
  }
  try {
    fs.lstatSync(path.join(output, "data"));
    throw new Error("Refusing to build over plugin data.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const minify = { target: "es2022", minify: true, legalComments: "none" };

function minifyBridge(source) {
  // The host is a raw TS template containing a raw Python string. Never parse
  // either as JS, or let generated delimiters escape either string.
  return source.replace(/BRIDGE_HTML = r'''<style>[\s\S]*?<\/script>'''/, html => {
    if (html.includes("${") || html.includes("`")) return html;
    return html.replace(/(<style>|<style id="lh-widget-styles">|<script>)([\s\S]*?)(<\/style>|<\/script>)/g,
      (original, open, body, close) => {
        const loader = open === "<script>" ? "js" : "css";
        const shrink = text => transformSync(text, { ...minify, loader, supported: { "template-literal": false } }).code;
        // Compile the deferred script separately: combining statements or
        // renaming across the split can leave dangling references in either half.
        const region = loader === "js" && /window\.__lhExtStart=1;([\s\S]*?)window\.__lhExtEnd=1;/.exec(body);
        const code = region
          ? shrink(body.replace(region[0], "")) + "window.__lhExtStart=1;" + shrink(region[1]) + "window.__lhExtEnd=1;"
          : shrink(body);
        if (/'''|`|\$\{|<\/(?:style|script)>/i.test(code)) return original;
        return open + code + close;
      });
  });
}

function minifyWidget(source, file) {
  // Read the cooked value (including escaped backticks and Unicode escapes).
  // Only replace an entire, interpolation-free widget constant, never its Python wrapper.
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!ts.isIdentifier(name) || !["BOARD_ESM", "STEPS_ESM"].includes(name.text)
          || !initializer || !ts.isNoSubstitutionTemplateLiteral(initializer)) continue;
      const { code } = transformSync(initializer.text, { ...minify, format: "esm" });
      // Board uses a non-raw Python literal; backslashes there would be decoded again.
      if (code.includes("'''") || (name.text === "BOARD_ESM" && code.includes("\\"))) return source;
      return source.slice(0, initializer.getStart(tree)) + JSON.stringify(code) + source.slice(initializer.end);
    }
  }
  return source;
}

// Lossless Python comment/blank-line stripper for embedded Python template strings.
// Preserves all string literals (single/double/triple), cell markers (# %%), and indentation.
function stripPythonComments(py, compactIndent = false) {
  const out = [];
  let inTriple = "";
  for (const raw of py.split("\n")) {
    let line = raw;
    const startedInTriple = Boolean(inTriple);
    let quote = "";
    let commentAt = -1;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inTriple) {
        if (ch === "\\") { i++; continue; }
        if (line.startsWith(inTriple, i)) { i += 2; inTriple = ""; }
        continue;
      }
      if (quote) {
        if (ch === "\\") { i++; continue; }
        if (ch === quote) quote = "";
        continue;
      }
      if (line.startsWith("'''", i) || line.startsWith('"""', i)) {
        inTriple = line.slice(i, i + 3);
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') { quote = ch; continue; }
      if (ch === "#") { commentAt = i; break; }
    }
    if (startedInTriple) {
      out.push(line);
      continue;
    }
    if (commentAt >= 0) {
      const comment = line.slice(commentAt);
      const keep = /^#\s*(?:%%|LearnHarness plugin helpers|Plugin helper cell)/.test(comment);
      if (!keep) line = line.slice(0, commentAt).replace(/[ \t]+$/, "");
    }
    if (!line.trim()) continue;
    if (compactIndent) {
      const m = /^( +)/.exec(line);
      if (m) {
        const n = m[1].length;
        line = " ".repeat(Math.floor(n / 4) + (n % 4)) + line.slice(n);
      }
    }
    out.push(line);
  }
  if (inTriple) throw new Error(`stripPythonComments ended inside unclosed ${inTriple}`);
  const lead = /^\r?\n/.test(py) ? "\n" : "";
  const trail = /\r?\n$/.test(py) ? "\n" : "";
  return lead + out.join("\n") + trail;
}

function minifyPythonTemplates(source, file) {
  // Compact indentation only on standalone top-level Python modules (not 4-space helper snippets).
  const compactIndent = /[\\/]runtime[\\/](host-server|host-audit|host-policy|offline|owner-shutdown|validator-runner)\.ts$|[\\/]source[\\/]assembler\.ts$/.test(file);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const replacements = [];
  const visit = node => {
    const isRaw = ts.isTaggedTemplateExpression(node) && node.tag.getText(tree) === "String.raw";
    const isHelperTemplate = !isRaw && /[\\/]source[\\/](normalizer|codelab|steps|board)\.ts$/.test(file) &&
      (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node));
    if (isRaw || isHelperTemplate) {
      const tpl = isRaw ? node.template : node;
      if (ts.isNoSubstitutionTemplateLiteral(tpl)) {
        const raw = source.slice(tpl.getStart(tree) + 1, tpl.end - 1);
        if (!raw.includes("BRIDGE_HTML = r'''") && (raw.includes("\n") && (/\bdef\s+|\bimport\s+|\bclass\s+|^\s*#/m.test(raw)))) {
          const shrunk = stripPythonComments(raw, compactIndent);
          if (shrunk.length < raw.length) replacements.push([tpl.getStart(tree) + 1, tpl.end - 1, shrunk]);
        }
      } else if (ts.isTemplateExpression(tpl)) {
        const parts = [tpl.head, ...tpl.templateSpans.map(s => s.literal)];
        for (const p of parts) {
          const start = p.getStart(tree) + 1;
          const end = p.end - (ts.isTemplateTail(p) ? 1 : 2);
          const raw = source.slice(start, end);
          if (!raw.includes("\n")) continue;
          // Skip chunks that begin or end inside a triple-quoted string or embedded ESM JS.
          if ((raw.match(/'''/g)?.length ?? 0) % 2 !== 0 || (raw.match(/"""/g)?.length ?? 0) % 2 !== 0) continue;
          if (/export function render/.test(raw)) continue;
          const shrunk = stripPythonComments(raw, compactIndent);
          if (shrunk.length < raw.length) replacements.push([start, end, shrunk]);
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!replacements.length) return source;
  replacements.sort((a, b) => b[0] - a[0]);
  let result = source;
  for (const [start, end, text] of replacements) {
    result = result.slice(0, start) + text + result.slice(end);
  }
  return result;
}

// Pool all large embedded Python/bridge/prose literals across backend modules into ONE shared
// Brotli dictionary (virtual:lh-pool) for maximum cross-file compression and faster V8 parse.
function collectLiterals(source, pool, minBytes = 200) {
  const tree = ts.createSourceFile("file.ts", source, ts.ScriptTarget.Latest);
  const replacements = [];
  const add = text => {
    const idx = pool.length;
    pool.push(text);
    return `_lhP[${idx}]`;
  };
  const visit = node => {
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText(tree) === "String.raw") {
      const tpl = node.template;
      if (ts.isNoSubstitutionTemplateLiteral(tpl)) {
        const text = tpl.rawText ?? source.slice(tpl.getStart(tree) + 1, tpl.end - 1);
        if (text.length >= minBytes) replacements.push([node.getStart(tree), node.end, add(text)]);
      } else if (ts.isTemplateExpression(tpl)) {
        const parts = [];
        let packedAny = false;
        const headRaw = source.slice(tpl.head.getStart(tree) + 1, tpl.head.end - 2);
        if (headRaw.length >= minBytes) { parts.push(add(headRaw)); packedAny = true; }
        else parts.push(JSON.stringify(headRaw));
        for (const span of tpl.templateSpans) {
          parts.push(`(${source.slice(span.expression.getStart(tree), span.expression.end)})`);
          const lit = span.literal;
          const end = lit.end - (ts.isTemplateTail(lit) ? 1 : 2);
          const raw = source.slice(lit.getStart(tree) + 1, end);
          if (raw.length >= minBytes) { parts.push(add(raw)); packedAny = true; }
          else parts.push(JSON.stringify(raw));
        }
        if (packedAny) replacements.push([node.getStart(tree), node.end, `(${parts.join("+")})`]);
      }
      return;
    }
    if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) {
      const text = node.text;
      if (text.length >= minBytes) replacements.push([node.getStart(tree), node.end, add(text)]);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!replacements.length) return source;
  replacements.sort((a, b) => b[0] - a[0]);
  let result = source;
  for (const [start, end, expr] of replacements) {
    result = result.slice(0, start) + expr + result.slice(end);
  }
  return 'import { _lhP } from "virtual:lh-pool";\n' + result;
}

function makeEmbeddedAssetsPlugin() {
  const pool = [];
  const transformed = new Map();
  const targets = [
    "src/instructions.ts",
    "src/marimo-server.ts",
    "src/backend.ts",
    "src/storage/claims.ts",
    ...fs.readdirSync(path.join(root, "src/runtime")).filter(f => f.endsWith(".ts")).map(f => `src/runtime/${f}`),
    ...fs.readdirSync(path.join(root, "src/source")).filter(f => f.endsWith(".ts")).map(f => `src/source/${f}`),
  ];
  for (const rel of targets) {
    const abs = path.resolve(root, rel);
    let contents = fs.readFileSync(abs, "utf8");
    if (abs.endsWith("host-bridge.ts")) {
      contents = collectLiterals(minifyBridge(contents), pool, 64);
    } else if (abs.endsWith("instructions.ts") || abs.endsWith("marimo-server.ts") || abs.endsWith("backend.ts") || abs.endsWith("claims.ts")) {
      contents = collectLiterals(contents, pool, 64);
    } else {
      if (abs.endsWith("board.ts") || abs.endsWith("steps.ts")) contents = minifyWidget(contents, abs);
      contents = collectLiterals(minifyPythonTemplates(contents, abs), pool, 64);
    }
    transformed.set(abs, contents);
  }
  const packedBuf = brotliCompressSync(Buffer.from(JSON.stringify(pool), "utf8"), {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
  });
  fs.writeFileSync(path.join(output, "pool.br"), packedBuf);
  return {
    name: "embedded-assets",
    setup(builder) {
      builder.onResolve({ filter: /^virtual:lh-pool$/ }, () => ({ path: "virtual:lh-pool", namespace: "lh-pool" }));
      builder.onLoad({ filter: /[\\/]src[\\/](instructions|marimo-server|backend|storage[\\/]claims|runtime[\\/][^\\/]+|source[\\/][^\\/]+)\.ts$/ }, ({ path: file }) => {
        const hit = transformed.get(path.resolve(file));
        return hit !== undefined ? { contents: hit, loader: "ts" } : undefined;
      });
      builder.onLoad({ filter: /.*/, namespace: "lh-pool" }, () => ({
        contents: `import * as _lhFs from "node:fs";\nimport * as _lhPath from "node:path";\nimport { brotliDecompressSync } from "node:zlib";\nexport const _lhP: string[] = JSON.parse(brotliDecompressSync(_lhFs.readFileSync(_lhPath.join(__dirname, "pool.br"))).toString("utf8"));\n`,
        loader: "ts",
      }));
    },
  };
}

const common = {
  absWorkingDir: root,
  bundle: true,
  ...minify,
  legalComments: "eof",
};

await build({
  ...common,
  entryPoints: ["src/main.ts"],
  outfile: path.join(output, "main.js"),
  format: "esm",
  platform: "browser",
});

await build({
  ...common,
  plugins: [makeEmbeddedAssetsPlugin()],
  entryPoints: ["src/backend.ts"],
  outfile: path.join(output, "backend.cjs"),
  format: "cjs",
  platform: "node",
});

for (const file of ["manifest.json", "LICENSE", "THIRD-PARTY.md"]) {
  if (fs.existsSync(path.join(root, file))) {
    fs.copyFileSync(path.join(root, file), path.join(output, file));
  }
}
const styles = fs.readFileSync(path.join(root, "src/styles.css"), "utf8");
fs.writeFileSync(path.join(output, "styles.css"), transformSync(styles, { ...minify, loader: "css" }).code);

const katex = path.join(root, "node_modules/katex/dist");
const mathjax = path.join(root, "node_modules/mathjax/es5");
const katexOut = path.join(output, "math/katex");
const mathjaxOut = path.join(output, "math/mathjax");
const extensions = "input/tex/extensions";
fs.mkdirSync(path.join(katexOut, "fonts"), { recursive: true });
fs.mkdirSync(path.join(mathjaxOut, extensions), { recursive: true });
for (const [src, dest] of [[katex, katexOut], [mathjax, mathjaxOut]]) {
  fs.copyFileSync(path.join(src, "../LICENSE"), path.join(dest, "LICENSE"));
}

await build({
  ...minify,
  entryPoints: [path.join(katex, "katex.mjs")],
  outfile: path.join(katexOut, "katex.mjs"),
  format: "esm",
});
const css = fs.readFileSync(path.join(katex, "katex.min.css"), "utf8");
fs.writeFileSync(path.join(katexOut, "katex.min.css"),
  css.replace(/,url\(fonts\/[^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, ""));
for (const font of fs.readdirSync(path.join(katex, "fonts"))) {
  if (font.endsWith(".woff2")) fs.copyFileSync(path.join(katex, "fonts", font), path.join(katexOut, "fonts", font));
}

// MathJax wraps each TeX glyph in "M" + path + "Z". Relative coordinates
// compress better, without rounding or changing the shape. Keep subpath
// starts absolute and only touch complete paths in the known integer grammar.
function relativeGlyph(pathData) {
  let x, y;
  return pathData.replace(/(^|ZM|[QLTHV])(-?\d+)(?: (-?\d+))?(?: (-?\d+) (-?\d+))?/g,
    (command, op, a, b, c, d) => {
      let result = command;
      if (op === "H") result = "h" + (a - x);
      if (op === "V") result = "v" + (a - y);
      if (op === "L" || op === "T") result = `${op.toLowerCase()}${a - x} ${b - y}`;
      if (op === "Q") result = `q${a - x} ${b - y} ${c - x} ${d - y}`;
      if (op !== "V") x = c ?? a;
      if (op !== "H") y = op === "V" ? a : d ?? b;
      return result.replaceAll(" -", "-");
    });
}

const svg = "tex-mml-svg.js";
const glyph = /"(-?\d+ -?\d+(?:Q-?\d+(?: -?\d+){3}|(?:ZM|[LT])-?\d+ -?\d+|[HV]-?\d+)+)"/g;
const component = fs.readFileSync(path.join(mathjax, svg), "utf8");
fs.writeFileSync(path.join(mathjaxOut, svg),
  "/* Modified by LearnHarness: SVG font paths use relative coordinates. */\n" +
  component.replace(glyph, (_, data) => `"${relativeGlyph(data)}"`));
// Loader.preLoad("input/tex-base", ...) in MathJax 3.2.2's combined SVG component.
const preloaded = new Set(["ams.js", "autoload.js", "configmacros.js", "newcommand.js", "noundefined.js", "require.js"]);
for (const file of fs.readdirSync(path.join(mathjax, extensions))) {
  if (file.endsWith(".js") && !preloaded.has(file)) {
    fs.copyFileSync(path.join(mathjax, extensions, file), path.join(mathjaxOut, extensions, file));
  }
}

// Pack all offline math JS/MJS/CSS into one lossless Brotli-Q11 stream (dist/math.br)
// so release ZIPs shed ~210 KB of DEFLATE overhead while preserving byte-for-byte parity.
function collectMathText(dir, prefix = "", out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) collectMathText(full, rel, out);
    else if (/\.(?:js|mjs|css)$/.test(name)) out.push({ rel, buf: fs.readFileSync(full) });
  }
  return out;
}
const mathEntries = collectMathText(path.join(output, "math"));
const mathManifest = Buffer.from(JSON.stringify(mathEntries.map(e => [e.rel, e.buf.length])), "utf8");
const mathHeader = Buffer.alloc(4);
mathHeader.writeUInt32LE(mathManifest.length, 0);
const mathRaw = Buffer.concat([mathHeader, mathManifest, ...mathEntries.map(e => e.buf)]);
fs.writeFileSync(path.join(output, "math.br"), brotliCompressSync(mathRaw, {
  params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
}));

for (const entry of ["main.js", "backend.cjs", "styles.css", "math.br"]) {
  console.log(`${entry}: ${fs.statSync(path.join(output, entry)).size} bytes`);
}
