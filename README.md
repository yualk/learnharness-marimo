# Marimo Visualizer for LearnHarness

Marimo Visualizer adds live reactive Python notebooks to LearnHarness teaching and practice sessions. Instead of generating one-off HTML and Canvas snippets, your tutor writes compact Python notebooks powered by [marimo](https://marimo.io) and renders them inline inside the chat.

![Fourier synthesis visualizer with draggable KaTeX formula, circular phase dial, KPI cards, Plotly spectrum, and native audio](docs/screenshots/fourier-tanglelatex-audio.png)

## Why marimo instead of single-file HTML

![Side by side comparison of a built-in HTML canvas demo and a Marimo Visualizer Bayesian notebook](docs/screenshots/html-vs-marimo.png)

Single-file HTML demos force the language model to hand-code solvers, charts, dark-mode styles, and controls from scratch in JavaScript. In four project examples, the model wrote about half as many output tokens in Python as in HTML. It can use real `numpy`, `scipy`, and `scikit-learn` calculations. Learners get draggable LaTeX equations, circular dials, wipe sliders, editable matrices, and playable audio, and every notebook exports as a standalone `.py` file for `marimo edit`.

## What it renders

With local execution enabled, the plugin creates a Python environment with `marimo`, `numpy`, `scipy`, `scikit-learn`, `pandas`, `plotly`, `altair`, `matplotlib`, `networkx`, and `wigglystuff`. Every notebook follows LearnHarness light and dark themes, fits narrow and wide chat panes, and exports as a standalone `.py` file.

### Draggable equations, circular dials, and native audio

The hero example above embeds a live `TangleLatex` equation so you can drag harmonic coefficients directly inside the formula. A `CircularSlider` dial rotates phase from `0` to `360` degrees, `mo.stat` and `mo.callout` summarize harmonic distortion, and `mo.audio` plays the synthesized NumPy waveform directly in the card.

### Image comparison sliders and animated derivations

![SVD image compression visualizer with before and after wipe slider, scree plot, and FormulaAnimation derivation](docs/screenshots/svd-image-compare.png)

Scrub the SVD rank while `@mo.cache` keeps the decomposition memoized in memory. Drag the `mo.image_compare` handle across original and rank-$k$ reconstructions, inspect the singular value decay, and step through the Eckart-Young proof with `FormulaAnimation`.

### Stateful experiments, KPI cards, and regime alerts

![Stateful Bayesian updating visualizer with coin flip buttons, TangleDistribution prior, KPI cards, and callout](docs/screenshots/bayes-state-callout.png)

Click **Flip +1** or **Flip +10** to stream new coin flips into `mo.state`, scrub the `TangleDistribution` Beta prior, and watch the 95% credible interval tighten in the Plotly density chart, `mo.stat` cards, and `mo.callout` alert.

### Control systems and differential equations

![PID servo control visualizer showing step response and phase portrait in dark mode](docs/screenshots/hero-pid-control.png)

Integrate a damped servo with `scipy.integrate.solve_ivp`. Tune proportional, integral, and derivative gains with `mo.ui.slider`, flip disturbance or saturation switches, and watch the step response and phase portrait update together.

### Grid search and pathfinding

![Maze pathfinding visualizer comparing Dijkstra, A*, and Greedy Best-First search](docs/screenshots/search-griddraw.png)

Draw walls directly on a `wigglystuff.GridDraw` board and scrub the expansion step. Dijkstra, A*, and Greedy Best-First search race side by side around a U-shaped trap.

### Linear algebra and Markov chains

![Markov chain visualizer with editable transition matrix and convergence plots](docs/screenshots/markov-matrix.png)

Edit transition probabilities directly in `mo.ui.matrix`, set an exact step count with `mo.ui.number`, and compare time evolution against the stationary distribution computed from eigenvectors.

### Direct manipulation on 2D phase planes

![Lotka-Volterra predator-prey phase plane with draggable ChartPuck and time series](docs/screenshots/ecology-chartpuck.png)

Drag a `ChartPuck` point across a Matplotlib vector field to pick new initial prey and predator populations. Both the phase trajectory and the coupled Plotly time series update immediately.

### Linked statistical brushing

![Simpson's Paradox visualizer using Altair interval brushing and a reactive data table](docs/screenshots/simpson-altair-brush.png)

Drag a selection box on an `mo.ui.altair_chart` scatter plot to filter subgroups. The fitted slope reverses live across the summary metrics and `mo.ui.table` below.

### Light theme parity and interactive heatmaps

![Black-Scholes option pricing visualizer in light mode with HeatmapSelect and payoff slice](docs/screenshots/light-mode-finance.png)

Switch LearnHarness to light mode or lock a theme in **Settings**. Inline `TangleChoice` switches between call and put contracts. Pin any cell in `HeatmapSelect` to inspect its payoff and time value slice.

## Requirements

- LearnHarness `0.9.0` or newer
- Either [`uv`](https://docs.astral.sh/uv/) (recommended for faster first-run setup) or Python `3.10` or newer with `venv` and `pip` on your `PATH`

**Execution is off by default. Upgrading a settings file that predates explicit trust does not turn it on.** A virtual environment isolates dependencies, not permissions. Validation runs generated Python, and displaying the notebook executes it again. Both can read or change files, access networks and start processes as your user. There is no OS sandbox. Do not enable this mode for untrusted content.

A blocked card offers **Run notebooks on this computer**. Expanding it does not authorize execution. Only the explicit **Allow local Python for all notebooks** action persists plugin-wide permission, including saved and future lessons. Source remains available without execution. You can also review or revoke trust under **Settings → Plugins → Marimo Visualizer**. After granting trust, saved cards can load; failed creation requests must be retried. See the [sandbox decision and evidence gates](docs/sandbox-decision.md). The first trusted request prepares the environment inside the plugin data directory. If `uv` is present, the plugin uses `uv venv` and `uv pip install`. Otherwise, it falls back automatically to `python -m venv` and `python -m pip install`.

## Install

### Install from Community plugins (once listed)

1. Open LearnHarness and go to **Settings** > **Community plugins** > **Browse** (with **Restricted mode** turned off).
2. Find **Marimo Visualizer**, install it, and enable it under **Installed plugins**.

### Install manually from a release ZIP

1. Download `marimo-visualizer-0.1.0.zip` from the [GitHub Release page](https://github.com/yualk/learnharness-marimo/releases/tag/v0.1.0).
2. In LearnHarness, open **Settings** > **Community plugins** and click the folder button next to **Installed plugins** (or open `plugins/` inside your LearnHarness data folder).
3. Extract the archive into `marimo-visualizer/dist/` so that `plugins/marimo-visualizer/dist/manifest.json` exists. When updating later, replace only `dist/` and preserve sibling `data/`.
4. Click **Refresh** in **Installed plugins**, enable **Marimo Visualizer**, and restart LearnHarness if you replaced already-loaded code.
5. For this development branch, review and enable trusted local execution in settings, then ask for an interactive diagram or simulation. The first run prepares the Python virtual environment using `uv` or `pip`, and later sessions start from the cached environment.

### Install from source

Clone the repository, place the LearnHarness plugin API type definitions in `.sdk/` (exported from LearnHarness), install Node dependencies, and copy the compiled bundle into your local LearnHarness plugins folder:

```bash
git clone https://github.com/yualk/learnharness-marimo.git
cd learnharness-marimo
npm install
npm run install:local -- "<path-to-learnharness-plugins-dir>"
```

Restart LearnHarness if it is already running.

## Agent tools

When enabled, the plugin registers five tools for both the `teacher` and `practice` agents.

| Tool | Purpose |
| --- | --- |
| `marimo_visualize` | Validate a marimo notebook, save it, and display it inline in the active chat. |
| `marimo_update_visualizer` | Supply `expectedRevision` plus new `code` or one literal `edit: {before, after}` with an exact, unique anchor in the stored source. Read the latest revision first. Updates validate before committing. |
| `marimo_read_visualizer` | Read the current or specified `revision` in this chat. Optionally request a 1-based `startLine` and `lineCount` from 1–200. |
| `marimo_widget_help` | Retrieve widget and layout usage recipes, including portable `predict` (predict → observe → explain) and `reference` (matched baseline) experiments. |
| `marimo_install_package` | Stage packages from the default set or learner-approved extra distribution names. New packages in a live environment require an explicit restart. |

Full replacements and small patches both create a new notebook revision. Control values and keyboard focus may reset. A stale expected revision or ambiguous edit refuses the write; re-read before retrying. **An earlier chat card follows the newest saved revision**; it is not an immutable transcript snapshot. Its Source and Download actions fetch the exact revision displayed when the action starts, not necessarily the one originally created by that message. To recover a particular historical version, call `marimo_read_visualizer` with its revision number before pruning; an unavailable revision fails instead of returning newer code.

Agent read/update tools are host-scoped to the current chat. The local settings UI can see the desktop owner’s full library; the frontend RPC does not supply an authenticated chat ID. Do not share live URLs. Neither chat scoping nor the browser perimeter confines trusted local Python.

## Portable helpers

Authoring cells can call eight short helpers. When the plugin saves a notebook, it expands any referenced helper into a normal `@app.cell` inside the `.py` file. Because the helper code lives in the file itself, downloaded notebooks run in standalone `marimo edit` with their public Python dependencies and no private LearnHarness module.

| Helper | Behavior |
| --- | --- |
| `lh_dark()` | Returns `True` when the active theme is dark and `False` in light mode. |
| `lh_palette()` | Returns theme-matched colors for text, grids, heatmaps, and data series. Includes semantic `active`, `reference`, `axis`, `outline`, `series` and `scalar` aliases. |
| `lh_plotly(fig, height=360, selectable=False)` | Themes default Plotly figures, fills unset layout/axis values, retains explicit custom templates and authored marks, and selects the drag mode according to `selectable`. |
| `lh_mpl(figsize=(5.5, 3.6))` | Creates an isolated Matplotlib `Figure` and `Axes` without touching global `pyplot` state. |
| `lh_altair(chart)` | Returns a themed final Altair composition with local defaults and preserves authored settings; wrap once with `mo.ui.altair_chart` if interaction is needed. |
| `lh_line(label, reference=False, engine="plotly")` | Returns named solid/dashed line arguments for Plotly, Matplotlib (`engine="mpl"`) or Altair (`engine="altair"`). |
| `lh_scatter_xy(widget)` | Extracts a clean `(N, 2)` NumPy array from a `ScatterWidget`. |
| `lh_graph_from(widget)` | Builds a `networkx` graph from an `EdgeDraw` widget while keeping isolated vertices. |

The authoring help includes opt-in comparison and offline/native control recipes. Existing downloaded notebooks retain their embedded helper definitions; they are not silently rewritten. For a raster widget with insufficient contrast, provide labeled native controls and exact value/units rather than relying on its colors.

The public-development [visual evaluator](bench/visual/README.md) is separate from the release bundle. Its results do not certify Windows Electron, learning outcomes, or a protected reserve.

## Settings

Open **Settings** > **Plugins** > **Marimo Visualizer** to adjust plugin behavior.

| Setting | Default | Behavior |
| --- | --- | --- |
| **Trust local Python execution** | Off | Refuses validation, live rendering and installs until enabled. Turning it off stops live sessions. Source and downloads remain available. |
| **Approved extra Python packages** | Empty | At most eight reviewed distribution names. Name approval is not a signed wheel or transitive lock. Removing a staged name discards the whole pending batch; revoked names cannot be activated across restarts. This does not uninstall previously active packages or undo installer actions. |
| **Appearance** | `Auto` | Follow the LearnHarness theme or lock notebooks to `Light` or `Dark`. |
| **Prefer Marimo over built-in HTML demos** | Enabled | Steer teaching and practice agents to call `marimo_visualize` instead of the built-in HTML `demo` tool. |
| **Show Python source drawer** | Enabled | Add an expandable source viewer and copy action to inline visualizer cards. |
| **Disconnected session retention** | `2 minutes` | Keep idle Python kernels in memory for `1`, `2`, `5`, or `10` minutes after you leave a chat. |

Only one plugin instance can own a local data directory. After a crash, reopen LearnHarness. If it cannot prove the old instance and its notebook processes are gone, follow the recovery message: close LearnHarness, reboot the computer, and reopen the app. Opening once before reboot lets this version mark an older, unversioned claim. Do not delete hidden claim files or kill a process based only on a saved PID. A plugin or app restart alone is not an OS reboot.

In **Notebook maintenance**, turn off Python and wait for shutdown before removing files. Download a backup of anything important. Deletion removes the notebook from the index, attempts to unlink each revision, and reports failures. The separate, confirmed prune action keeps the last five revisions per notebook; older downloads can then fail. It skips unrecognized files. Neither action is secure erasure.

Below the settings rows, the **Python runtime** panel shows runtime health, whether `uv` or `pip` manages the environment, the installed `marimo` version, and a **Restart** button. A **Restart required** notice distinguishes saved server settings (session retention and source visibility) from the currently running configuration. Restarting ends existing kernels. The panel lists any staged names separately from installed packages; **Discard staged packages** abandons that pending batch without stopping sessions or uninstalling active packages. Discard also works with Python turned off.

## Size and measured performance

Historical developer measurements on Windows at baseline `0cb2da6`, not numbers for this upgrade. They do not establish patch-token savings, a latency floor, or a speedup in this branch.

| Metric | Value | Notes |
| --- | --- | --- |
| Built plugin size (`dist/`) | `112.2 KB` | `main.js` (`19.4 KB`), `backend.cjs` (`83.5 KB`), `styles.css` (`7.6 KB`), manifest, and license files. |
| Release archive (`marimo-visualizer-0.1.0.zip`) | `40.9 KB` | Contains only the six `dist/` files. |
| Permanent agent prompt overhead | `2,722` chars | Concept-to-widget routing map and preinstalled package list. Full recipes load on demand through `marimo_widget_help`. |
| Concept-to-widget routing and first-try validation | `15/15` (`100%`) | Tested across 15 STEM prompts on both fast (`gpt-6.3-astra` low) and budget (`gpt-6.2-sol` low) model tiers with zero validation warnings. |
| Authored output tokens vs. HTML | `49.0%` fewer | Four-domain benchmark (economics, quantum mechanics, Markov chains, softmax): `3,823` tokens for Marimo vs. `7,497` tokens for HTML. |
| Warm notebook validation | `132` to `158 ms` | Measured on Plotly notebooks using the warm validation worker. |
| Warm inline notebook render | `850` to `950 ms` | Python kernel startup and execution take about `42 ms`. The rest is marimo frontend and Plotly bundle hydration. |

Saved HTML demos still paint faster in the browser (about `43 ms` once written) because they skip notebook frontend hydration. During live chat generation, shorter Python code and real scientific libraries reduce generation time and avoid re-implementing solvers in JavaScript.

See [Design and architecture](docs/design.md) for how the local server, `uv` and `pip` bootstrap, asset cache, warm validator, and resize bridge work.

## Development

Run the following commands from the repository root:

```bash
npm run typecheck
npm test
npm run build
npm run pack:release
```

`npm test` runs backend, frontend, storage, source normalization and runtime policy regressions. `npm run pack:release` builds `dist/` and writes `release/marimo-visualizer-0.1.0.zip`.

## License

MIT. See [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
