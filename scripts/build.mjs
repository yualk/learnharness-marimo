import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
        const { code } = transformSync(body, { ...minify, loader, supported: { "template-literal": false } });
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

const embeddedAssets = {
  name: "embedded-assets",
  setup(builder) {
    builder.onLoad({ filter: /[\\/]src[\\/](marimo-server|source[\\/](board|steps))\.ts$/ }, ({ path: file }) => {
      const source = fs.readFileSync(file, "utf8");
      const contents = file.endsWith("marimo-server.ts") ? minifyBridge(source) : minifyWidget(source, file);
      return { contents, loader: "ts" };
    });
  },
};

const common = {
  absWorkingDir: root,
  bundle: true,
  ...minify,
  legalComments: "eof",
  plugins: [embeddedAssets],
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

for (const entry of ["main.js", "backend.cjs", "styles.css"]) {
  console.log(`${entry}: ${fs.statSync(path.join(output, entry)).size} bytes`);
}
