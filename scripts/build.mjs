import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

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

const common = {
  absWorkingDir: root,
  bundle: true,
  target: "es2022",
  minify: true,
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
fs.copyFileSync(path.join(root, "src/styles.css"), path.join(output, "styles.css"));

// Preserve relative URLs for CSS fonts and MathJax's on-demand component loader.
function copyMathAssets(name, source, entries) {
  const dependency = path.join(root, "node_modules", name);
  const destination = path.join(output, "math", name);
  fs.mkdirSync(destination, { recursive: true });
  fs.copyFileSync(path.join(dependency, "LICENSE"), path.join(destination, "LICENSE"));
  for (const entry of entries) {
    fs.cpSync(path.join(dependency, source, entry), path.join(destination, entry), { recursive: true });
  }
}

copyMathAssets("katex", "dist", ["katex.mjs", "katex.min.css", "fonts"]);
copyMathAssets("mathjax", "es5", [
  "tex-mml-svg.js",
  "input/tex",
  "input/mml",
  "ui",
  "a11y",
  "sre/mathmaps",
  // The MathJax menu can switch the SVG renderer to CommonHTML.
  "output/chtml.js",
  "output/chtml",
]);

for (const entry of ["main.js", "backend.cjs", "styles.css"]) {
  console.log(`${entry}: ${fs.statSync(path.join(output, entry)).size} bytes`);
}
