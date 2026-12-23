# Design and architecture

This document explains why Marimo Visualizer runs a local Python server, how it supports both `uv` and `pip`, how saved notebooks stay portable, and which trade-offs come with that choice.

## Why a local marimo server instead of HTML or browser WASM

LearnHarness already includes a built-in HTML `demo` tool. HTML works well for custom WebGL shaders and real-time 60fps games because the browser executes the file directly.

Scientific topics hit a different limit. Writing an ODE solver, an eigenvector calculation, a classifier, and dark-mode charts from scratch in one HTML file burns thousands of output tokens. Those hand-rolled scripts also break contrast and numerical stability often.

Browser Python runtimes such as Pyodide avoid a local Python process. However, downloading and starting WASM builds of `numpy`, `scipy`, and `scikit-learn` adds heavy browser startup time and limits native packages.

Marimo Visualizer takes the local desktop path instead:

- After explicit local trust, one ASGI server runs from a dedicated virtual environment. It does not isolate local files, networking or subprocesses.
- Every chat visualizer mounts as a route on that shared server, so multiple cards in one chat do not spawn separate Python servers.
- Agents write short declarative Python cells backed by `numpy`, `scipy`, `scikit-learn`, `plotly`, `altair`, `matplotlib`, `networkx`, and `wigglystuff`.

## Automatic `uv` and `pip` environment bootstrap

Not every learner installs `uv`. When the plugin prepares its virtual environment or installs an extra PyPI package, `resolvePythonInstaller()` checks local tooling in order:

1. If `uv` is available on `PATH` or in standard user bin folders, the plugin creates `.venv` with `uv venv` and installs packages with `uv pip install`.
2. If `uv` is absent, the plugin probes for Python `3.10` or newer with `venv` support (`py -3.13` through `py -3`, `python3`, or `python`), creates `.venv` with `-m venv`, bootstraps `pip` with `-m ensurepip` if needed, and installs packages with `-m pip install`.

Both paths pin `marimo==0.25.2` so the embedded linter matches the installed marimo internal API.

### Staged packages vs. active packages

An approved, not-yet-installed distribution is staged in a separate generation. Existing cards keep using the active environment during staging. The learner can **Restart** to try the new generation (all live kernels end), or **Discard staged packages** to keep working without a restart. Removing approval for any staged name invalidates the whole pending batch. An approval change does not uninstall packages from an already active environment. These checks do not make third-party code safe.

### Saving server settings

The card's source drawer reflects the current frontend preference. The running Python server keeps the source visibility and disconnected-session retention used at launch. Changing either setting marks a restart as required; reverting both to the active values clears that notice. Do not restart running lessons automatically to apply a preference.

## Portable notebooks without a private package

Most visualizers repeat the same setup: detect dark mode, pick readable colors, style transparent Plotly charts, and isolate Matplotlib figures from global `pyplot` state.

Shipping a private Python module would break any `.py` file you download and open outside LearnHarness. Instead, the backend sends raw source to a Python normalization endpoint. Its stdlib-only parser, embedded from `src/source/normalizer.ts`, does not execute the submitted source:

1. It strips outer Markdown fences and leading BOM bytes.
2. It adds missing `import marimo`, `app = marimo.App(...)`, and `app.run()` wrappers automatically.
3. It injects each referenced helper (`lh_dark`, `lh_palette`, `lh_plotly`, `lh_mpl`, `lh_scatter_xy`, `lh_graph_from`, `lh_line`, `lh_altair`, or `lh_table`) as a plain `@app.cell` and wires its name into dependent cell arguments.

The result stays short during model generation and runs directly in standalone `marimo edit` with zero custom dependencies.

## Fast validation without stale state

Every call to `marimo_visualize` or `marimo_update_visualizer` validates the notebook before LearnHarness shows the card. Validation checks Python syntax, marimo graph rules, and real cell execution. The plugin does not automatically retry validation after a transport failure: the notebook may already have executed and produced side effects. Review the error and source before retrying.

The original Windows measurement of cold Python validation was `1.3` to `1.4` seconds on Plotly notebooks because package imports dominate startup. To cut that wait without sharing state across runs, the host keeps one warm disposable worker pre-imported for the detected library profile. Each validation consumes that worker and spawns a fresh replacement in the background. That baseline measured warm Plotly validation at `132` to `158 ms`, and every check still runs in a separate process (with the same user permissions, not OS sandboxing).

## Browser caching, theme sync, and resize recovery

Inline iframes pay a frontend hydration cost whenever marimo loads its JavaScript bundles. Several mechanisms reduce repeat load cost and prevent UI glitches:

- **Stable loopback port and immutable assets:** The host prefers `127.0.0.1:38421` and falls back to an ephemeral loopback port if busy. It serves marimo static files from `/lh-assets/marimo-<version>` with `Cache-Control: public, max-age=31536000, immutable`.
- **Module preloading and warmup:** Inline HTML injects `<link rel="modulepreload">` tags for marimo's lazy entry and Plotly bundles. A one-shot hidden warmup frame primes the browser cache once per server start.
- **Deferred virtual-file eviction:** AnyWidget components such as `HeatmapSelect` serve temporary `.js` and `.css` modules from marimo's in-memory storage. The host delays removing those bundles by 15 seconds on one background thread so reactive re-runs do not cut off active browser imports.
- **Shadow-DOM theme and chrome sync:** Marimo ships sage-tinted card tokens (`--sage-*`, `--card`) that clash with neutral dark surfaces. The embedded bridge overrides those tokens inside light DOM and open shadow roots (`marimo-stat`, `marimo-anywidget`, `marimo-button`, `marimo-callout-output`, `marimo-vega`) so stat cards, formula boxes, neutral buttons, and tables match LearnHarness surfaces while floating Vega action menus stay hidden.
- **Anti-jitter height stabilization and resize recovery:** Inline cards suppress transient height changes during active slider scrubs, ignore sub-8px oscillation noise, and debounce shrinks by 300 ms with a 350 ms post-release grace window. A `ResizeObserver` on the host card posts width-only relayout messages, and the bridge resizes shadow-DOM Plotly instances directly and adapts narrow subplot headers so charts never stick or overflow after window resizes.
- **Accidental drag-box and axis-pan guard:** By default, marimo wraps Plotly charts with box-select drag mode enabled, and Plotly also allows dragging along axis edges to pan ranges off-screen. `lh_plotly` sets `dragmode=False`, `scrollZoom=False`, `doubleClick=False`, and `fixedrange=True` on Cartesian axes unless `selectable=True`, and the embedded bridge disables invisible axis drag handles for non-selectable plots so charts cannot be displaced and stuck.

- **Initial render state:** bridge connection, paint hint and initial output settlement are separate. The UI keeps a deadline after fallback reveal; failure leaves an explicit Retry diagnostic rather than an endless loading indicator. Settlement is a bounded DOM heuristic, not a mathematical or interaction oracle. The public multi-card benchmark separately verifies actual marks and updated values.
- **Learner-first tables:** `lh_table` uses marimo public options; collapse secondary evidence with `mo.accordion`. Fixed-size canvases keep their pointer coordinate map rather than stretching pixel data. Legacy notebooks are preserved; old raw tables need a source revision to adopt quiet defaults.

## Trade-offs

- **First-run bootstrap:** The first visualizer waits for `uv` or `pip` to create the virtual environment and install the base Python packages. Subsequent sessions reuse the cached environment.
- **Saved-file paint latency:** Once written to disk, a plain HTML file still opens faster in the browser (about `43 ms`) than a warm marimo iframe (`850` to `950 ms`). Marimo must still hydrate its web runtime and Plotly bundle.
- **Local Python requirement:** This architecture assumes desktop LearnHarness with either `uv` or Python `3.10` or newer installed locally and does not target browser-only environments.
