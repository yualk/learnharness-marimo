# Marimo Visualizer for LearnHarness

Ask your LearnHarness tutor to explain a concept, and get a live experiment inside the chat. You can drag numbers inside a formula, rotate a 3D surface, and watch linked charts update on your computer through [marimo](https://marimo.io). **Moving a control runs local Python and does not make another model call.**

![Digits being drawn on a pad while a neural network guesses them: a 0 becomes a 9 with one stroke, and the drawing moves through a 3D map of real handwritten digits](docs/screenshots/draw-a-digit.webp)

Draw a digit, and a neural network classifies it stroke by stroke. The model trains on your computer in under a second with `scikit-learn` and 9,429 images. The 3D map plots where your drawing lands among 1,797 real handwritten digits. This example lesson was written by hand, and the clip is a scripted recording played at an even speed.

> Try asking: "Why does gradient descent zigzag? Let me change the learning rate."

Every lesson includes slider playback, **Reset all controls**, **Source** (with **Edit & Run** to test your own Python edits), **Download notebook**, and full screen. In full screen, press Left or Right to move between lessons in the chat. Maps let you drag points and obstacles directly, and algorithm traces step forward one action at a time.

[HTML or marimo](#html-demo-or-marimo-lesson) · [Gallery](#gallery) · [Install and updates](#install-and-updates) · [Recommended settings](#recommended-changes-from-the-defaults) · [Offline use](#does-it-work-offline) · [Agent tools](#agent-tools) · [Settings reference](#settings)

## HTML demo or marimo lesson?

LearnHarness can already generate built-in HTML demos. With this plugin enabled, the tutor uses marimo for the same teaching moments: a parameter to sweep, a process to step through, a distribution to sample, or a misconception to test live.

The HTML demos below came from real study sessions. The marimo lessons cover the same topics with the same numbers.

**When does a bigger step make the loss worse?** Both views show a learning rate of 0.90. The 3D surface adds every other learning rate, so you can see the valley at 0.5 and the ridge at 1.

![Left: an HTML demo with sliders, preset buttons, a parabola and a step table. Right: a marimo lesson with a draggable formula, a 3D surface of loss against learning rate and step, and the walk on the curve](docs/screenshots/compare-rate.png)

**When does simulated annealing accept a worse move?** Both views show the same move, temperature, and random draw.

![Left: an HTML demo with one acceptance curve and three sliders. Right: a marimo lesson with a 3D surface over cost change and temperature beside the matching slice](docs/screenshots/compare-anneal.png)

| Aspect | Built-in HTML demo | Marimo lesson |
| --- | --- | --- |
| Who writes it | A background builder that sees only a written brief | The tutor, who sees what you just answered |
| Learning rate | 551 token brief and 3,777 tokens of HTML | 1,000 tokens of Python |
| Annealing | 330 token brief and 2,677 tokens of HTML | 853 tokens of Python |
| L1 and L2 | 505 token brief and 2,773 tokens of HTML | 989 tokens of Python |
| Gradient depth | 599 token brief and 4,472 tokens of HTML | 848 tokens of Python |
| Time to screen | Median 4 min 38 s while the lesson continues | On screen when the tool call finishes (validation takes about 1.5 s after code generation) |
| Formula | Plain text in most demos | Typeset math, colored like the chart, with numbers you can drag |
| Best fit | Games, custom animation, or sharing one HTML file | Real models, 3D views, datasets, and lessons you revise in place |

Token counts use the `o200k_base` tokenizer. HTML timings come from job records for 34 demos. The four marimo lessons in the table were written by hand for comparison. In a separate run, 12 model-authored marimo lessons had a median of 2,024 tokens. Built-in HTML demos can use a cheaper builder model, so fewer tokens do not guarantee a lower API bill.

## Gallery

Each image below was captured in Chromium using the plugin's own renderer. The first four lessons and the light-theme lesson were written by the tutor during real LearnHarness chats. You can download any lesson as a `.py` file and run it with `marimo edit` after installing its Python dependencies.

### Why does a neural network need hidden neurons?

Paint your own points, then add neurons. A straight line cannot separate the middle region, but a small hidden layer bends around it.

![Painted blue and orange points beside sliders, a closed decision boundary around the blue points, and the matching 3D score surface](docs/screenshots/neural-network.png)

### How does a robot arm reach a point?

Drag the hand. The two circles mark where the elbow can sit, and the shaded bands mark points out of reach.

![Two-link arm with a draggable hand and both elbow poses beside a chart of elbow angle against distance](docs/screenshots/robot-arm.png)

### How do smooth waves add up to a square one?

Add one sine wave at a time. The corners get sharper, while the overshoot beside the jump stays near 9%.

![Seven sine waves summed into a near-square wave beside a zoomed view of the overshoot](docs/screenshots/square-wave.png)

### You tested positive. How worried should you be?

Press the buttons to add test results. With a rare illness, one positive test still leaves you probably healthy.

![100 dots, nine of them sick, beside a line showing belief rising from 0.1% to 8.7% after one positive test](docs/screenshots/medical-test.png)

### Why does gradient descent zigzag?

Drag the learning rate, then play the steps. The path crosses the valley floor while the chart tracks the loss at each step.

![Gradient descent lesson: a zigzag path on a 3D loss surface beside a chart of the loss at every step, under a formula with a draggable learning rate](docs/screenshots/gradient-descent.png)

### Where do two waves cancel?

Drag the spacing and wavelength inside the formula. The 3D ripples and the intensity bands on the far screen update together.

![3D ripples from two sources beside a curve of light intensity against angle](docs/screenshots/wave-interference.png)

### How much gradient reaches the first layer?

The surface plots every network depth and gain at once. The pink path tracks your choice, and the white line marks where the gradient neither shrinks nor explodes.

![3D surface of gradient size against gain and depth beside a chart of gradient size at each layer](docs/screenshots/gradient-flow.png)

### Which way can you flatten a cloud and lose the least?

Turn the projection direction and watch the points collapse. PCA finds the darkest valley on the heatmap.

![3D point cloud pressed along one direction beside a heatmap of the spread lost for every direction](docs/screenshots/pca-cloud.png)

### Which cell does A* open next?

Adjust the heuristic weight, then step through the search. The bars split each frontier node into cost so far and remaining estimate.

![A* on a terrain map beside a bar chart of the waiting list, split into cost so far and estimate](docs/screenshots/astar-map.png)

### Light theme

Lessons follow the LearnHarness theme. Drag the formula coefficients to turn a dome into a saddle, then rotate the dial to slice it in any direction.

![A saddle surface with a pink slice across it, beside the slice drawn as a curve, in the light theme](docs/screenshots/light-theme.png)

## Requirements

Before you install the plugin, confirm that your machine has the following tools:

- LearnHarness `0.9.0` or newer
- Either [`uv`](https://docs.astral.sh/uv/) (recommended for faster first-run setup) or Python `3.11` or newer with `venv` and `pip` on your `PATH`

## Install and updates

You can install Marimo Visualizer from the LearnHarness Community plugins catalog, from a release ZIP, or from source.

### Install from Community plugins (recommended for automatic updates)

Installing from the catalog lets LearnHarness verify releases and apply updates automatically. Follow these steps:

1. Open LearnHarness and go to **Settings > Community plugins**.
2. If **Restricted mode** is on, turn it off.
3. Click **Browse**, find **Marimo Visualizer**, and click **Install**.
4. Open **Installed plugins** and enable **Marimo Visualizer**.
5. Optional but recommended: turn on **Automatic updates** for **Marimo Visualizer** in **Installed plugins**.
6. Review the execution notice, then enable **Trust local Python execution** under **Settings > Plugins > Marimo Visualizer** (or directly from any blocked lesson card).

### How automatic updates work

For an unchanged catalog install, LearnHarness manages updates without touching your saved lessons:

- Click **Update now** in **Settings > Community plugins** to stage a newer compatible release on demand, or turn on the per-plugin **Automatic updates** toggle (Off by default) to stage updates automatically.
- LearnHarness applies a staged release on your next cold start, only after verifying that the release is still listed and that both the installed build and staged ZIP pass integrity checks.
- Updates replace `dist/` and keep your `data/` directory (saved notebooks, Python virtual environment, and settings) and enabled state intact.
- Manual ZIP installs and locally modified plugin folders are not managed by catalog updates. To switch from a manual install to automatic updates, remove the manual `dist/` install and reinstall **Marimo Visualizer** from **Settings > Community plugins > Browse** while keeping your `data/` folder.

### Install manually from a release ZIP

Use a release ZIP if the plugin is not yet listed in **Browse** or if you want to pin a specific build:

1. Download `marimo-visualizer-0.7.0.zip` from the [GitHub Release page](https://github.com/yualk/learnharness-marimo/releases/tag/v0.7.0).
2. Open **Settings > Community plugins** in LearnHarness and click the folder button next to **Installed plugins** (or open `plugins/` inside your LearnHarness data directory).
3. Extract the ZIP into `marimo-visualizer/dist/` so that `plugins/marimo-visualizer/dist/manifest.json` exists. When updating manually later, replace only `dist/` and keep sibling `data/`.
4. Click **Refresh** in **Installed plugins**, enable **Marimo Visualizer**, and restart LearnHarness if you replaced already-loaded code.
5. Enable **Trust local Python execution** if you trust local notebook execution on this machine, then ask your tutor for an interactive diagram or simulation.

### Install from source

Place the LearnHarness plugin API type definitions in `.sdk/` (exported from LearnHarness), then build and install the bundle:

```bash
git clone https://github.com/yualk/learnharness-marimo.git
cd learnharness-marimo
pnpm install
pnpm run install:local -- "<path-to-learnharness-plugins-dir>"
```

Restart LearnHarness if it is already running.

## Settings

Open **Settings > Plugins > Marimo Visualizer** to review or change plugin preferences. The table below lists every setting and its default value.

| Setting | Default | Recommended | What it controls |
| --- | --- | --- | --- |
| **Trust local Python execution** | Off | **On** (personal machine) | Allows local validation, live notebooks, transcript recovery on synced chats, and HTML exports. Turning it off stops all live kernels. |
| **Approved extra Python packages** | Empty | Keep empty until needed | Lists up to eight reviewed package names beyond the 12 bundled defaults. |
| **Appearance** | `Auto` | Keep `Auto` | Matches the LearnHarness theme, or locks notebooks to `Light` or `Dark`. |
| **Prefer Marimo over built-in HTML demos** | On | Keep On | Steers teaching and practice agents to call `marimo_visualize` instead of the built-in HTML `demo` tool. |
| **Show Python source drawer** | On | Keep On | Adds **Source**, **Copy**, and **Edit & Run** controls to chat cards. |
| **Keep lessons live after leaving a chat** | `5 minutes` | `5 minutes` or `10 minutes` | Keeps up to two recent lessons alive in the background (and up to eight during rapid chat updates) for `1`, `2`, `5`, or `10` minutes so returning restores them with your slider state intact. |

In addition to plugin settings, **Settings > Community plugins** provides a per-plugin **Automatic updates** toggle that defaults to **Off**.

### Recommended changes from the defaults

Two changes turn a fresh install into a complete daily setup.

#### Turn on Trust local Python execution (default: Off)

Execution starts off by design so installing the plugin never runs Python on your machine without explicit consent. Upgrading from an older settings file that predates explicit trust also leaves execution off. With execution off, the tutor cannot create or validate new lessons, saved cards cannot run, synced chats on a new device cannot rebuild missing notebooks, and HTML export stays disabled.

Enabling **Trust local Python execution** unlocks the full plugin:

- The tutor can generate, validate, and revise interactive notebooks inside your chats.
- Saved cards start local Python on demand and run offline after setup.
- Synced chats opened on a second computer rebuild their missing notebooks from the chat transcript.
- **Edit & Run** in the source drawer lets you test your own Python edits in an isolated learner fork.

A Python virtual environment isolates packages, not OS permissions. Validation and live notebooks run as your OS user and can read or modify your files. The offline guard blocks ordinary network and subprocess calls, not native extensions or deliberately hostile code. Enable **Trust local Python execution** only on machines where you trust the notebooks you run. You can grant consent in **Settings > Plugins > Marimo Visualizer**, or expand **Run notebooks on this computer** on any blocked card and click **Allow local Python for all notebooks**.

#### Turn on Automatic updates (default: Off)

If you installed Marimo Visualizer from **Settings > Community plugins > Browse**, open **Settings > Community plugins** and turn on **Automatic updates** for **Marimo Visualizer**. LearnHarness stages each newer compatible release, checks its integrity on your next cold start, and keeps your `data/` folder (saved notebooks, virtual environment, and settings) intact.

#### Optional adjustments

You can leave the remaining defaults as they are. Raise **Keep lessons live after leaving a chat** to `10 minutes` if you switch between chats often and want slider positions preserved longer, or lower it to `1 minute` or `2 minutes` on low-RAM machines. Turn off **Show Python source drawer** if you do not read or edit notebook code and prefer a simpler card header.

### Cross-device chat sync

If you sync LearnHarness chats across devices (for example, with the GitHub Sync plugin), LearnHarness syncs chat transcripts under `data/chats/` but does not sync plugin data under `data/plugins/marimo-visualizer/data/`.

When you open a synced chat on a new machine, Marimo Visualizer detects that a card's notebook file is not stored locally yet:

- If **Trust local Python execution** is off, the card prompts you to allow local Python before restoring anything.
- Once **Trust local Python execution** is on, the plugin replays the chat's `marimo_visualize` and `marimo_update_visualizer` history (including failed-draft fixes and multi-revision edits), normalizes the notebook, saves it under its original ID and revision, and mounts it live.
- Notebooks that you explicitly deleted on that device stay deleted and are not restored. Notebooks that require an unapproved extra package pause until you approve the package in settings.

### Runtime controls and notebook maintenance

Below the settings rows, the **Python runtime** panel displays runtime health, whether `uv` or `pip` manages the environment, the installed `marimo` version, and a **Restart** button:

- A **Restart required** notice tells you when saved server settings (session retention or source drawer visibility) differ from the running server. Clicking **Restart** applies them and stops active kernels.
- Newly approved extra packages are staged separately from installed packages. Click **Restart** to activate staged packages, or click **Discard staged packages** to drop the pending batch without stopping active sessions. Revoking a staged package name discards the whole pending batch, and **Discard staged packages** also works while local Python is off.

Only one plugin instance can own a local data directory. After a crash, reopen LearnHarness. If LearnHarness cannot prove the previous instance and its Python child processes have exited, follow the recovery prompt: close LearnHarness, reboot the computer, and reopen the app. Do not delete hidden claim files or kill processes manually based only on a saved PID.

Before using **Notebook maintenance**, download a backup of any lesson you want to keep, turn off **Trust local Python execution**, and wait for the runtime to become idle:

- **Delete** removes the selected notebook from the index, records its ID so synced chats do not resurrect it, and removes its revision files.
- **Keep last five revisions per notebook** prunes older revision files while keeping the five newest revisions per notebook. Older historical downloads stop working after pruning. Unrecognized files are left untouched.

## Does it work offline?

**Yes, after initial setup.** Once the Python environment is prepared, lessons run without internet access. The plugin bundles MathJax and KaTeX locally, restricts notebook traffic to `127.0.0.1`, and blocks ordinary Python network requests.

| Action | Internet needed? |
| --- | --- |
| Ask the tutor to write or revise a lesson | Yes, when using a hosted model |
| Prepare Python on first run or install an approved extra package | Yes, once per package install (later runs reuse the local environment) |
| Open a saved card, run a simulation, or move a control | No (the card talks to local Python over `127.0.0.1`) |
| Render equations in charts, `TangleLatex`, or `FormulaAnimation` | No (MathJax and KaTeX ship with the plugin) |

Notebook code cannot fetch remote data, load external scripts or images, or spawn subprocesses. Embed small datasets inside the notebook instead. A few `wigglystuff` widgets that load remote bundles from a CDN (such as `Excalidraw` and `ObservablePlot`) and Plotly maps that download geographic outlines do not work offline.

This offline guard prevents accidental external requests, not deliberate escapes. Downloaded `.py` files opened outside LearnHarness run without the plugin's offline guard and may load KaTeX or MathJax from a CDN.

## Agent tools

When enabled, the plugin registers five tools for both the `teacher` and `practice` agents.

| Tool | Purpose |
| --- | --- |
| `marimo_visualize` | Assemble plain Python cells split by `# %%` (or a complete marimo notebook), validate the notebook, save it, and display it in the chat. |
| `marimo_update_visualizer` | Update a saved notebook by passing `expectedRevision` with either a single unique `edit: { before, after }` or replacement `code`. After a validation failure, pass `visualizerId: "draft"` with one edit to patch the kept draft without resending the whole notebook. |
| `marimo_read_visualizer` | Read the current or requested `revision` in the current chat. Full reads omit generated helper code. Pass 1-based `startLine` and `lineCount` (1 to 200) to read a line window. |
| `marimo_widget_help` | Fetch compact usage recipes for named widgets, helpers, and experiment patterns such as `predict` and `reference`. |
| `marimo_install_package` | Stage packages from the 12 defaults or your **Approved extra Python packages** list. Activating new packages in a live environment requires an explicit restart. |

Both full replacements and small patches create a new revision. Control values and keyboard focus may reset when a revision updates. A stale `expectedRevision` or ambiguous edit rejects the write so the agent can re-read first.

Each chat card stays pinned to the revision its message created so the surrounding explanation remains accurate. A card five or more revisions behind the latest revision displays the newest revision instead, because pruning keeps only the last five revisions. **Source** and **Download notebook** operate on the revision currently shown.

Agent read and update tools are scoped to the active chat. The local settings UI can inspect the desktop owner's full library, and live localhost URLs should not be shared. Neither chat scoping nor the browser perimeter confines trusted local Python.

## Portable helpers

When the plugin saves or exports a notebook, it embeds any referenced `lh_*` helpers as standard `@app.cell` definitions. Exported `.py` and `.ipynb` files require only public Python packages and no private LearnHarness module.

| Helper | Behavior |
| --- | --- |
| `lh_dark()` | Returns `True` in dark mode and `False` in light mode. |
| `lh_palette()` | Returns theme-matched colors for text, grids, heatmaps, and data series, including `active`, `reference`, `axis`, `outline`, `series`, and `scalar` keys. |
| `lh_plotly(fig, height=360, selectable=False)` | Applies theme defaults to a Plotly figure while preserving explicit templates and marks, and sets drag mode from `selectable`. |
| `lh_mpl(figsize=(5.5, 3.6))` | Creates an isolated Matplotlib `Figure` and `Axes` without mutating global `pyplot` state. |
| `lh_altair(chart)` | Applies theme defaults to a final Altair composition while preserving authored settings. Wrap once with `mo.ui.altair_chart` for selection. |
| `lh_line(label, reference=False, engine="plotly")` | Returns named solid or dashed line styling for Plotly, Matplotlib (`engine="mpl"`), or Altair (`engine="altair"`). |
| `lh_title(question, latex="")` | Displays the lesson question and an optional formula. Color macros (`\blue{...}`, `\pink{...}`, `\teal{...}`, `\gold{...}`, `\purple{...}`, `\orange{...}`, and `\lime{...}`) match the chart palette. |
| `lh_formula(latex, name=(value, low, high, step, color))` | Renders a formula whose `\tangle{name}` numbers you can drag or type. Read values from `formula.values["name"]`. |
| `lh_metrics(*items)` | Renders a responsive strip of labels, values, optional units, and notes. |
| `lh_table(data, **options)` | Displays a compact table without pagination for small datasets. |
| `lh_pane(el, side="left", width=None)` | Places content in a left or right pane with an optional width limit. |
| `lh_board(points, boxes, xlim, ylim, snap=None)` | Renders a 2D map with draggable points and boxes (mouse, touch, or arrow keys). Read `board.points` and `board.boxes`, and call `board.draw(lines, heat=...)` to redraw paths and backgrounds in place. |
| `lh_steps(graph=None, levels=(), pos=None, axes=None)` | Records algorithm steps with `steps.add("what happens", on=..., path=..., lists=..., grids=..., ask=...)` so you can step through trees, graphs, queues, and matrices without rerunning Python. |
| `lh_compare(before, after, before_label="Original", after_label="After", value=50.0)` | Compares two image arrays with a draggable divider. |
| `lh_scatter_xy(widget)` | Extracts a clean `(N, 2)` NumPy array from a `ScatterWidget`. |
| `lh_graph_from(widget)` | Builds a `networkx` graph from an `EdgeDraw` widget while keeping isolated vertices. |

## Startup and performance

The plugin starts Python on demand. Multiple open cards share one local Marimo server, while each card renders its own notebook frontend. A fresh isolated Python process validates each new or revised notebook before saving it.

In three paired Windows development runs with the same saved PID, statistics, and finance cards:

- Median server startup dropped from **3.31 s to 1.42 s**.
- Time until all three cards responded to verified input dropped from **6.92 s to 6.36 s**.
- Compressed local assets cut loopback HTTP traffic from **36.2 MB to 13.5 MB**.

These measurements come from fresh Chromium and Python processes with dependencies already installed, not first-install or packaged Electron runs. Fresh per-notebook validation trades some authoring speed for isolation: one lightweight notebook validated in **1.50 s** cold versus **0.36 s** with a standby worker.

See [Design and architecture](docs/design.md) for runtime internals.

## Development

Run the following commands from the repository root:

```bash
pnpm run typecheck
pnpm test
pnpm run build
pnpm run pack:release
pnpm run verify:iframe
pnpm run verify:drag
```

`pnpm test` runs the backend, frontend, storage, transcript recovery, source normalization, and runtime policy test suites (241 tests with `LH_CHART_PYTHON` and `LH_EXPORT_VENV` set). `pnpm run pack:release` builds `dist/` and writes `release/marimo-visualizer-0.6.5.zip`.

## License

MIT. See [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
