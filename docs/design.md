# Design and architecture

This document explains why Marimo Visualizer runs a local Python server, how it supports both `uv` and `pip`, how saved notebooks stay portable, and which trade-offs come with that choice.

## Why a local marimo server instead of HTML or browser WASM

LearnHarness already includes a built-in HTML `demo` tool. HTML works well for custom WebGL shaders and real-time 60fps games because the browser executes the file directly.

Scientific topics hit a different limit. Writing an ODE solver, an eigenvector calculation, a classifier, and dark-mode charts from scratch in one HTML file burns thousands of output tokens. Those hand-rolled scripts also break contrast and numerical stability often.

Browser Python runtimes such as Pyodide avoid a local Python process. However, downloading and starting WASM builds of `numpy`, `scipy`, and `scikit-learn` adds heavy browser startup time and limits native packages.

Marimo Visualizer takes the local desktop path instead:

- After explicit local trust, one ASGI server runs from a dedicated virtual environment. It is not an OS sandbox; the offline guard below blocks ordinary network and process calls.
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
2. It turns plain Python cells, split by `# %%`, into a marimo notebook (`src/source/assembler.ts`). See the next section.
3. It adds missing `import marimo`, `app = marimo.App(...)`, and `app.run()` wrappers.
4. It injects each referenced `lh_*` helper as a plain `@app.cell` and wires its name into dependent cell arguments.

The result stays short during model generation and runs directly in standalone `marimo edit` with zero custom dependencies.

## What a finished lesson looks like

A cheap prompt that yields a dull lesson saves nothing. The 0.4.0 prompt listed tools but never described a good lesson, so models wrote long text, grey charts and lone steppers. The prompt now asks for one shape: a question with a color-linked formula, one hands-on control, two linked views of a real model, live readings and one sentence. `marimo_widget_help(["example"])` returns a complete lesson to match, and a test runs that example against every rule.

Code supplies the finish: `lh_title` and `lh_formula` share the chart palette, `lh_plotly` gives surfaces, heatmaps and 3D scenes themed colors, mesh lines and a clear first view. Formulas render large and shrink to fit their column.

## Taking over from the built-in demo

LearnHarness tells the tutor to call `demo` whenever a concept is dynamic, and plugins can't remove or replace a built-in tool. The routing line therefore repeats the same cues and claims them for marimo, and the description of `marimo_visualize` does too. It also states what differs: no brief, no background job, and the lesson is on screen when the call returns. The reminder to point at a control comes back in the tool's reply, so it costs nothing until a lesson exists.

## Rules live in code, not in the prompt

A rule in the model's instructions costs tokens in every chat and can still be ignored. The standing prompt therefore only says what to teach and which tool fits; a test caps its length at 2,500 characters. Everything mechanical belongs to one of two places.

**The assembler does it.** It adds imports, cell functions, arguments, returns and `mo.ui.anywidget` wrappers. It starts a new cell where a control is first read, makes names reused across cells private, shows controls that nothing displays, and places a drawing canvas beside the chart that depends on it.

**The validator checks it.** Errors stop the lesson; notes don't.

| Rule | Result |
| --- | --- |
| `hidden-output`: output inside `if`/`else` is never shown | Error |
| `nothing-shown`: no cell shows anything | Error |
| `single-job`: `n_jobs` would start processes | Error |
| `no-widget-remount`, `side-by-side-panes`, `locked-axes`, `fluid-charts`, `paired-chart-heights`, `paired-top-margins`, `expanded-derivations` | Error |
| `no-cache`, `repeated-fits`, `tangle-digits` | Note |
| `unfinished`: no question, second view or live readings | Note |
| `wall-of-text`: over 700 characters of prose in the lesson | Note |
| `free-axes`: an axis rescales as a slider moves | Note |
| A slider changes nothing or raises an error | Note |

Rules apply when a lesson is created or changed. Saved lessons keep opening as they are.

A failed lesson is kept for that chat, so the model repairs it with one small edit to `draft` instead of sending the whole lesson again. A successful result says what was checked.

An error report is the error itself and the lesson line that caused it, not a traceback. If a widget was called wrongly, the report includes that widget's recipe, so the fix does not need another lookup.

## Traces are recorded once

Hand-tracing search, backpropagation or a matrix product needs steps, not sliders. `lh_steps` (`src/source/steps.ts`) copies the real state each time the algorithm calls `add`, lays out the graph, and sends every step to the browser together. Stepping therefore never waits for Python. The tallest step sets the height, and changing a control reruns the algorithm at the same step.

## Fast validation without stale state

Every call to `marimo_visualize` or `marimo_update_visualizer` validates the notebook before LearnHarness shows the card. Validation checks Python syntax, marimo graph rules, and real cell execution. The plugin does not automatically retry validation after a transport failure: the notebook may already have executed and produced side effects. Review the error and source before retrying.

Each validation starts a separate Python process on demand, with the same user permissions (not OS sandboxing). After a notebook passes, the same process moves each slider through up to six positions for at most 2.5 seconds and reports sliders that change nothing or raise an error. These notes never reject a notebook. Opening saved notebooks does not start a standby validator. New and edited notebooks pay the cost of importing their own dependencies during validation.

## Browser delivery, theme sync, and resize recovery

- **On-demand assets:** The host prefers `127.0.0.1:38421` and falls back to an ephemeral loopback port if busy. Versioned marimo assets use `Cache-Control: no-store` and negotiate gzip for large files. The plugin does not open hidden frames or preload chart bundles.
- **Deferred virtual-file eviction:** AnyWidget components such as `HeatmapSelect` serve temporary `.js` and `.css` modules from marimo's in-memory storage. The host delays removing those bundles by 15 seconds on one background thread so reactive re-runs do not cut off active browser imports.
- **Shadow-DOM theme and chrome sync:** Marimo ships sage-tinted card tokens (`--sage-*`, `--card`) that clash with neutral dark surfaces. The embedded bridge overrides those tokens inside light DOM and open shadow roots (`marimo-stat`, `marimo-anywidget`, `marimo-button`, `marimo-callout-output`, `marimo-vega`) so stat cards, formula boxes, neutral buttons, and tables match LearnHarness surfaces while floating Vega action menus stay hidden.
- **Anti-jitter height stabilization and resize recovery:** Inline cards suppress transient height changes during active slider scrubs, ignore sub-8px oscillation noise, and debounce shrinks by 300 ms with a 350 ms post-release grace window. A `ResizeObserver` on the host card posts width-only relayout messages, and the bridge resizes shadow-DOM Plotly instances directly and adapts narrow subplot headers so charts never stick or overflow after window resizes.
- **Accidental drag-box and axis-pan guard:** By default, marimo wraps Plotly charts with box-select drag mode enabled, and Plotly also allows dragging along axis edges to pan ranges off-screen. `lh_plotly` sets `dragmode=False`, `scrollZoom=False`, `doubleClick=False`, and `fixedrange=True` on Cartesian axes unless `selectable=True`, and the embedded bridge disables invisible axis drag handles for non-selectable plots so charts cannot be displaced and stuck.
- **Balanced rows:** Equal-width cells leave uneven gaps around square charts. The bridge sizes each square chart to its row, gives any other chart the remaining width, and narrows and centers the lesson when a row of squares cannot fill the card. In full screen, chart height is whatever the rest of the lesson leaves free. Rows that pair a chart with a drawing canvas keep their own sizing.
- **Interactive 3D:** Plotly scenes and `ThreeWidget` turn on drag and carry zoom and reset buttons. The camera survives redraws. The wheel scrolls the page until the learner clicks into the scene, and always zooms in full screen.
- **Instant chat return:** LearnHarness deletes a chat's DOM on every switch, which would restart its notebooks. Just before that, cards move their live iframe aside with `Element.moveBefore()`, which does not reload it, and take it back when the chat reopens. Up to eight are kept, for the session retention time. Where `moveBefore` is missing, cards reload as before. A `removeChild` guard is installed on the card's own ancestors only and is removed with the last card.
- **Play, reset and full screen:** Each slider with at least four positions gets a play button. It waits for the chart between steps and stops as soon as the learner touches a control. Reset loads a fresh copy behind the current lesson and swaps them when it is ready. In full screen, Left and Right move between lessons unless a control is using those keys.
- **Steady scrolling:** A card reserves the height it had last time at that width and applies its final height once, when its output has settled. Cards passed in a fast scroll do not start, and at most two notebooks open at a time.
- **One draw per update:** marimo's Plotly component asks for several identical redraws after each value change. The bridge skips a request that repeats the same figure within 250 ms. Charts with a visible mode bar are always redrawn.
- **Narrow cards:** Below 560 px, the bridge wraps chart titles and grows the top margin and height so the legend sits below the title; the authored figure is kept and restored on widening. Below 820 px, stacked controls share a row. Display equations shrink to at most 55% before scrolling. `HeatmapSelect` draws smaller cells, so its labels and pointer positions stay accurate, and `ThreeWidget` narrows its scene. Cards can grow to 2200 px before they scroll internally.
- **Initial render state:** bridge connection, paint hint and initial output settlement are separate. The UI keeps a deadline after fallback reveal; failure leaves an explicit Retry diagnostic rather than an endless loading indicator. Settlement is a bounded DOM heuristic, not a mathematical or interaction oracle.
- **Learner-first tables:** `lh_table` uses marimo public options; collapse secondary evidence with `mo.accordion`. Fixed-size canvases keep their pointer coordinate map rather than stretching pixel data. Legacy notebooks are preserved; old raw tables need a source revision to adopt quiet defaults.

## Offline by default

After installation, displaying and running a lesson makes no outbound request. Three layers enforce this:

- **Bundled assets:** `dist/math/` contains KaTeX and MathJax. The host rewrites the CDN addresses hardcoded in marimo and wigglystuff to `/lh-assets/math` in memory, without changing installed packages. If an upgrade changes those addresses, the host logs that a patch did not match and the request is blocked.
- **Browser policy:** A Content Security Policy limits scripts, styles, fonts, images, frames and connections to the loopback origin. The iframe can't open popups, and the bridge cancels clicks on external links. A script that deliberately navigates its own frame is not covered.
- **Python guard:** `src/runtime/offline.ts` installs an audit hook and socket wrappers before marimo or notebook code is imported, in both the server and the validator. Only the host's own validator launch and process cleanup may start a process.

Installers run outside the guard because they need the network. Audit hooks are not a sandbox: native extensions and hostile code can bypass them. Native Python therefore stays off until the user allows it.

Run `python tests/browser/test_offline.py --data DIR --chromium PATH` to render the widget catalog in cold browser contexts with external requests blocked and reported. `DIR` must be a disposable data directory with a prepared `.venv`. Run `npm run build` first.

## Trade-offs

- **First-run bootstrap:** The first visualizer waits for `uv` or `pip` to create the virtual environment and install the base Python packages. Subsequent sessions reuse the cached environment.
- **Saved-file paint latency:** Once written to disk, a plain HTML file still opens faster in the browser (about `43 ms`) than a warm marimo iframe (`850` to `950 ms`). Marimo must still hydrate its web runtime and Plotly bundle.
- **Local Python requirement:** This architecture assumes desktop LearnHarness with either `uv` or Python `3.10` or newer installed locally and does not target browser-only environments.
