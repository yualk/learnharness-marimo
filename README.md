# Marimo Visualizer for LearnHarness

Ask your LearnHarness tutor to show you something, and get a live experiment in the chat: a formula with numbers you can drag, a 3D view you can turn, and a chart that follows along. [marimo](https://marimo.io) runs the Python on your computer. **Moving a control doesn't need another model call.**

![Digits being drawn on a pad while a neural network guesses them: a 0 becomes a 9 with one stroke, and the drawing moves through a 3D map of real handwritten digits](docs/screenshots/draw-a-digit.webp)

Draw a digit, and a neural network reads it stroke by stroke. It was trained on this computer in under a second, with scikit-learn and 9,429 images. The 3D map shows where your drawing lands among 1,797 real handwritten digits. This showcase lesson was written by hand, and the clip is a scripted recording played at an even speed.

> Try asking: "Why does gradient descent zigzag? Let me change the learning rate."

Every lesson has a play button on its sliders, a **Reset all controls** button, and full screen, where Left and Right move between the lessons in the chat. Maps let you drag the points and obstacles themselves. Algorithms play one step at a time.

[HTML or marimo?](#html-demo-or-marimo-lesson) · [Gallery](#gallery) · [Install](#install) · [Offline use](#does-it-work-offline) · [Agent tools](#agent-tools) · [Settings](#settings)

## HTML demo or marimo lesson?

LearnHarness can already build HTML demos. With this plugin, the tutor uses marimo for the same moments: a parameter to sweep, a process to step, a distribution to sample, or an answer that shows you're unsure how something changes.

These HTML demos came from real study sessions. The marimo lessons cover the same topic with the same numbers.

**When does a bigger step make the loss worse?** Both show a learning rate of 0.90. The 3D view adds every other learning rate, so you can see the chasm at 0.5 and the ridge at 1.

![Left: an HTML demo with sliders, preset buttons, a parabola and a step table. Right: a marimo lesson with a draggable formula, a 3D surface of loss against learning rate and step, and the walk on the curve](docs/screenshots/compare-rate.png)

**When does simulated annealing accept a worse move?** Both show the same move, temperature and random draw.

![Left: an HTML demo with one acceptance curve and three sliders. Right: a marimo lesson with a 3D surface over cost change and temperature beside the matching slice](docs/screenshots/compare-anneal.png)

| | Built-in HTML demo | Marimo lesson |
| --- | --- | --- |
| Who writes it | A background builder that sees only a written brief | The tutor, who knows what you just got wrong |
| Learning rate | 551 token brief + 3,777 tokens of HTML | 1,000 tokens of Python |
| Annealing | 330 token brief + 2,677 tokens of HTML | 853 tokens of Python |
| L1 and L2 | 505 token brief + 2,773 tokens of HTML | 989 tokens of Python |
| Gradient depth | 599 token brief + 4,472 tokens of HTML | 848 tokens of Python |
| From request to screen | Median 4 min 38 s, while the lesson carries on | On screen when the tool call ends. Checking takes about 1.5 s after the code is written |
| Formula | Usually plain text | Typeset, colored like the chart, with numbers you can drag |
| Better for | Games, custom animation, sharing one HTML file | Real models, 3D, data, and lessons you can revise |

Token counts use the `o200k_base` tokenizer. The HTML times come from the job records of 34 demos. The four marimo lessons were written by hand for this comparison. In a separate test, 12 lessons written by a model had a median of 2,024 tokens. HTML demos may use a cheaper builder model, so fewer tokens doesn't always mean a lower price.

## Gallery

These are live lessons captured in Chromium with the plugin's own renderer. The first four and the light one were written by the tutor during real LearnHarness chats. You can download any lesson as a `.py` file and open it with `marimo edit` once its dependencies are installed.

### Why does a neural network need hidden neurons?

Paint your own points, then add neurons. A straight line can't fence off the middle, but a few bends can.

![Painted blue and orange points beside sliders, a closed decision boundary around the blue points, and the matching 3D score surface](docs/screenshots/neural-network.png)

### How does a robot arm reach a point?

Drag the hand. The two circles show where the elbow can sit, and the shaded bands are out of reach.

![Two-link arm with a draggable hand and both elbow poses beside a chart of elbow angle against distance](docs/screenshots/robot-arm.png)

### How do smooth waves add up to a square one?

Add one wave at a time. The corners get sharper, but the overshoot beside the jump stays near 9%.

![Seven sine waves summed into a near-square wave beside a zoomed view of the overshoot](docs/screenshots/square-wave.png)

### You tested positive. How worried should you be?

Press the buttons to add test results. With a rare illness, one positive test still leaves you probably healthy.

![100 dots, nine of them sick, beside a line showing belief rising from 0.1% to 8.7% after one positive test](docs/screenshots/medical-test.png)

### Why does gradient descent zigzag?

Drag the learning rate, then play the steps. The path crosses the valley floor while the chart shows the loss at each step.

![Gradient descent lesson: a zigzag path on a 3D loss surface beside a chart of the loss at every step, under a formula with a draggable learning rate](docs/screenshots/gradient-descent.png)

### Where do two waves cancel?

Drag the spacing and wavelength inside the formula. The ripples and the bands on a far screen change together.

![3D ripples from two sources beside a curve of light intensity against angle](docs/screenshots/wave-interference.png)

### How much gradient reaches the first layer?

The surface shows every network at once. The pink path is yours, and the white line marks where the gradient neither shrinks nor grows.

![3D surface of gradient size against gain and depth beside a chart of gradient size at each layer](docs/screenshots/gradient-flow.png)

### Which way can you flatten a cloud and lose the least?

Turn the press direction and watch the points collapse. PCA finds the darkest valley on the map.

![3D point cloud pressed along one direction beside a heatmap of the spread lost for every direction](docs/screenshots/pca-cloud.png)

### Which cell does A* open next?

Change the weight on the estimate, then step through the search. The bars show why the next cell wins.

![A* on a terrain map beside a bar chart of the waiting list, split into cost so far and estimate](docs/screenshots/astar-map.png)

### Light theme

Lessons follow the app's theme. Here, drag the numbers to turn a dome into a saddle, and turn the dial to slice it in any direction.

![A saddle surface with a pink slice across it, beside the slice drawn as a curve, in the light theme](docs/screenshots/light-theme.png)

## Does it work offline?

**Yes, after setup.** Lessons run without internet access. The plugin bundles its math renderers, limits the notebook page to your own computer, and blocks ordinary Python network calls.

| What happens | Internet needed? |
| --- | --- |
| Ask the tutor to write or revise a notebook | Yes, if you use a hosted model |
| Prepare Python or install a package you approved | Normally yes. Later launches reuse the installed environment. |
| Open a saved card, run a simulation or move a control | No. The card talks to Python over `127.0.0.1` (your own computer). |
| Show equations in charts, `TangleLatex` or `FormulaAnimation` | No. MathJax and KaTeX ship with the plugin. |

Lessons can't fetch remote data, load a script or image from another site, or start other programs. Put the data in the notebook instead. Older notebooks that download data will show an error. A few `wigglystuff` widgets that load their code from a CDN, such as `Excalidraw` and `ObservablePlot`, don't work, and neither do Plotly maps that download their outlines.

**This is a guard against accidental requests, not a security sandbox.** Python still runs with your permissions, so native extensions or deliberately hostile code can get around it. Downloaded `.py` files opened outside LearnHarness don't have these limits and may load KaTeX or MathJax from a CDN.

## Requirements

- LearnHarness `0.9.0` or newer
- Either [`uv`](https://docs.astral.sh/uv/) (recommended for faster first-run setup) or Python `3.10` or newer with `venv` and `pip` on your `PATH`

**Execution is off by default. Upgrading a settings file that predates explicit trust does not turn it on.** A virtual environment isolates dependencies, not permissions. Validation runs generated Python, and displaying the notebook executes it again. Both can read or change files as your user. The offline guard blocks ordinary network and process calls, but there is no OS sandbox. Do not enable this mode for untrusted content.

A blocked card offers **Run notebooks on this computer**. Expanding it does not authorize execution. Only the explicit **Allow local Python for all notebooks** action persists plugin-wide permission, including saved and future lessons. Source remains available without execution. You can also review or revoke trust under **Settings → Plugins → Marimo Visualizer**. After granting trust, saved cards can load; failed creation requests must be retried. The first trusted request prepares the environment inside the plugin data directory. If `uv` is present, the plugin uses `uv venv` and `uv pip install`. Otherwise, it falls back automatically to `python -m venv` and `python -m pip install`.

## Install

### Install from Community plugins (once listed)

1. Open LearnHarness and go to **Settings** > **Community plugins** > **Browse** (with **Restricted mode** turned off).
2. Find **Marimo Visualizer**, install it, and enable it under **Installed plugins**.

### Install manually from a release ZIP

1. Download `marimo-visualizer-0.6.3.zip` from the [GitHub Release page](https://github.com/yualk/learnharness-marimo/releases/tag/v0.6.3).
2. In LearnHarness, open **Settings** > **Community plugins** and click the folder button next to **Installed plugins** (or open `plugins/` inside your LearnHarness data folder).
3. Extract the archive into `marimo-visualizer/dist/` so that `plugins/marimo-visualizer/dist/manifest.json` exists. When updating later, replace only `dist/` and preserve sibling `data/`.
4. Click **Refresh** in **Installed plugins**, enable **Marimo Visualizer**, and restart LearnHarness if you replaced already-loaded code.
5. Review the execution permissions, enable local Python if you trust the notebooks, then ask for an interactive diagram or simulation.

### Install from source

Clone the repository, place the LearnHarness plugin API type definitions in `.sdk/` (exported from LearnHarness), install Node dependencies, and copy the compiled bundle into your local LearnHarness plugins folder:

```bash
git clone https://github.com/yualk/learnharness-marimo.git
cd learnharness-marimo
pnpm install
pnpm run install:local -- "<path-to-learnharness-plugins-dir>"
```

Restart LearnHarness if it is already running.

## Agent tools

When enabled, the plugin registers five tools for both the `teacher` and `practice` agents.

| Tool | Purpose |
| --- | --- |
| `marimo_visualize` | Take plain Python cells split by `# %%` (or a full marimo notebook), assemble and validate them, save the notebook and show it in the chat. |
| `marimo_update_visualizer` | Send `expectedRevision` with one `edit: {before, after}` whose `before` text appears exactly once, or with new `code`. After a failed attempt, use `visualizerId: "draft"` and one edit; the failed source is kept, so it isn't sent again. Updates validate before saving. |
| `marimo_read_visualizer` | Read the current or specified `revision` in this chat. Full reads leave out the plugin's helper code. Optionally request a 1-based `startLine` and `lineCount` from 1–200. |
| `marimo_widget_help` | Retrieve widget and layout usage recipes, including portable `predict` (predict → observe → explain) and `reference` (matched baseline) experiments. |
| `marimo_install_package` | Stage packages from the default set or learner-approved extra distribution names. New packages in a live environment require an explicit restart. |

Full replacements and small patches both create a new notebook revision. Control values and keyboard focus may reset. A stale expected revision or ambiguous edit refuses the write; re-read before retrying. **Each chat card keeps the revision its message created**, so the explanation beside it stays true. A card five or more revisions behind shows the newest one instead, because pruning may have removed its own. Source and Download fetch the revision on display. To recover a particular historical version, call `marimo_read_visualizer` with its revision number before pruning; an unavailable revision fails instead of returning newer code.

Agent read/update tools are host-scoped to the current chat. The local settings UI can see the desktop owner’s full library; the frontend RPC does not supply an authenticated chat ID. Do not share live URLs. Neither chat scoping nor the browser perimeter confines trusted local Python.

## Portable helpers

When the plugin saves a notebook, it expands referenced helpers into normal `@app.cell` definitions. Downloaded notebooks need their public Python dependencies but no private LearnHarness module.

| Helper | Behavior |
| --- | --- |
| `lh_dark()` | Returns `True` when the active theme is dark and `False` in light mode. |
| `lh_palette()` | Returns theme-matched colors for text, grids, heatmaps, and data series. Includes semantic `active`, `reference`, `axis`, `outline`, `series` and `scalar` aliases. |
| `lh_plotly(fig, height=360, selectable=False)` | Themes default Plotly figures, fills unset layout/axis values, retains explicit custom templates and authored marks, and selects the drag mode according to `selectable`. |
| `lh_mpl(figsize=(5.5, 3.6))` | Creates an isolated Matplotlib `Figure` and `Axes` without touching global `pyplot` state. |
| `lh_altair(chart)` | Returns a themed final Altair composition with local defaults and preserves authored settings; wrap once with `mo.ui.altair_chart` if interaction is needed. |
| `lh_line(label, reference=False, engine="plotly")` | Returns named solid/dashed line arguments for Plotly, Matplotlib (`engine="mpl"`) or Altair (`engine="altair"`). |
| `lh_title(question, latex="")` | Shows the lesson's question and a formula. `\blue{…}`, `\pink{…}`, `\teal{…}`, `\gold{…}`, `\purple{…}`, `\orange{…}` and `\lime{…}` match the chart colors. |
| `lh_formula(latex, name=(value, low, high, step, color))` | A formula whose `\tangle{name}` numbers can be dragged or typed. A number is colored only when a chart uses that color. Read `formula.values["name"]`. |
| `lh_metrics(*items)` | Displays a responsive strip of labels, values, optional units and notes. |
| `lh_table(data, **options)` | Shows a compact table without pagination for small datasets. |
| `lh_pane(el, side="left", width=None)` | Places content in a left or right pane with an optional width limit. |
| `lh_board(points, boxes, xlim, ylim, snap=None)` | A map with draggable points and boxes (mouse, touch or arrow keys). Read `board.points` and `board.boxes`; `board.draw(lines, heat=...)` redraws paths and background in place. |
| `lh_steps(graph=None, levels=(), pos=None, axes=None)` | Traces an algorithm. Call `steps.add("what happens", on=..., path=..., lists=..., grids=..., ask=...)` as it runs, and the learner steps through trees, graphs, queues and matrices without running Python again. |
| `lh_compare(before, after, before_label="Original", after_label="After", value=50.0)` | Compares two image arrays with a draggable divider. |
| `lh_scatter_xy(widget)` | Extracts a clean `(N, 2)` NumPy array from a `ScatterWidget`. |
| `lh_graph_from(widget)` | Builds a `networkx` graph from an `EdgeDraw` widget while keeping isolated vertices. |

The authoring help includes opt-in comparison and offline/native control recipes. Existing downloaded notebooks retain their embedded helper definitions; they are not silently rewritten. For a raster widget with insufficient contrast, provide labeled native controls and exact value/units rather than relying on its colors.

## Settings

Open **Settings** > **Plugins** > **Marimo Visualizer** to adjust plugin behavior.

| Setting | Default | Behavior |
| --- | --- | --- |
| **Trust local Python execution** | Off | Refuses validation, live rendering and installs until enabled. Turning it off stops live sessions. Source and downloads remain available. |
| **Approved extra Python packages** | Empty | At most eight reviewed distribution names. Name approval is not a signed wheel or transitive lock. Removing a staged name discards the whole pending batch; revoked names cannot be activated across restarts. This does not uninstall previously active packages or undo installer actions. |
| **Appearance** | `Auto` | Follow the LearnHarness theme or lock notebooks to `Light` or `Dark`. |
| **Prefer Marimo over built-in HTML demos** | Enabled | Steer teaching and practice agents to call `marimo_visualize` instead of the built-in HTML `demo` tool. |
| **Show Python source drawer** | Enabled | Add an expandable source viewer and copy action to inline visualizer cards. |
| **Keep lessons live after leaving a chat** | `5 minutes` | Return within `1`, `2`, `5`, or `10` minutes and up to eight recent lessons come back instantly, with their controls where you left them. |

Only one plugin instance can own a local data directory. After a crash, reopen LearnHarness. If it cannot prove the old instance and its notebook processes are gone, follow the recovery message: close LearnHarness, reboot the computer, and reopen the app. Opening once before reboot lets this version mark an older, unversioned claim. Do not delete hidden claim files or kill a process based only on a saved PID. A plugin or app restart alone is not an OS reboot.

In **Notebook maintenance**, turn off Python and wait for shutdown before removing files. Download a backup of anything important. Deletion removes the notebook from the index, attempts to unlink each revision, and reports failures. The separate, confirmed prune action keeps the last five revisions per notebook; older downloads can then fail. It skips unrecognized files. Neither action is secure erasure.

Below the settings rows, the **Python runtime** panel shows runtime health, whether `uv` or `pip` manages the environment, the installed `marimo` version, and a **Restart** button. A **Restart required** notice distinguishes saved server settings (session retention and source visibility) from the currently running configuration. Restarting ends existing kernels. The panel lists any staged names separately from installed packages; **Discard staged packages** abandons that pending batch without stopping sessions or uninstalling active packages. Discard also works with Python turned off.

## Startup and performance

The plugin starts Python on demand. Opening several cards shares one local server, but each card still loads its own notebook frontend. A fresh process validates each new or revised notebook before saving it.

In three paired Windows development runs with the same saved PID, statistics and finance cards, median server startup fell from **3.31 s to 1.42 s**. All three cards responded to verified input in **6.36 s**, down from **6.92 s**. Compressed assets reduced local HTTP traffic from **36.2 MB to 13.5 MB**. Those bytes crossed the loopback interface, not the internet.

These are fresh Chromium and Python processes with dependencies already installed, not first-install or packaged Electron timings. Fresh validation trades some authoring speed for isolation: one lightweight notebook took **1.50 s** to validate versus **0.36 s** with a standby worker.

See [Design and architecture](docs/design.md) for the runtime.

## Development

Run the following commands from the repository root:

```bash
pnpm run typecheck
pnpm test
pnpm run build
pnpm run pack:release
pnpm run verify:iframe
```

`pnpm test` runs backend, frontend, storage, source normalization and runtime policy regressions. `pnpm run pack:release` builds `dist/` and writes `release/marimo-visualizer-0.6.3.zip`.

## License

MIT. See [LICENSE](LICENSE) and [THIRD-PARTY.md](THIRD-PARTY.md).
