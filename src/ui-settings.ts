import type { PluginSettingsRow, PluginUi } from "learnharness-plugin-api";
import { normalizePackageList, type ThemeMode } from "./contract.ts";
import { button, element } from "./ui-frame.ts";
import { message, runtimeLabel, type PluginStore, type SettingsPatch } from "./ui-state.ts";

export function renderSettings(container: HTMLElement, signal: AbortSignal, store: PluginStore, ui: PluginUi) {
  if (signal.aborted) return;
  const root = element(container, "div", "settings");
  const loadError = element(root, "div", "error");
  loadError.setAttribute("role", "status");
  const retry = button(root, "Retry", signal, () => void store.resync());
  retry.hidden = true;

  async function save(patch: SettingsPatch) {
    if (signal.aborted) return;
    await store.updateSettings(patch, signal);
  }

  function buildRows(state: PluginStore["state"]): PluginSettingsRow[] {
    const disabled = state.loading || !!state.error;
    const parseNames = (value: string) => normalizePackageList(value.split(",").map(v => v.trim()).filter(Boolean));
    return [
      { key: "trustLocalPython", type: "toggle", label: "Trust local Python execution",
        description: "Off by default. Validation and live notebooks can read or change your files, use the network and start processes. Turning this off stops all live notebooks.",
        value: state.settings.trustLocalPython, disabled, onChange: value => save({ trustLocalPython: value }) },
      { key: "allowedExtraPackages", type: "text", label: "Approved extra Python packages",
        description: "Comma-separated distribution names (up to eight). Review each dependency; an installer can run code with your permissions.",
        value: state.settings.allowedExtraPackages.join(", "), disabled,
        validate: value => { try { parseNames(value); } catch (e) { return message(e); } },
        onChange: value => save({ allowedExtraPackages: parseNames(value) }) },
      { key: "enableSaddleAssessment", type: "toggle", label: "Enable the saddle-point assessment pilot",
        description: "Lets the tutor offer a native coordinate question. Nothing is sent from your notebooks.",
        value: state.settings.enableSaddleAssessment, disabled, onChange: value => save({ enableSaddleAssessment: value }) },
      {
        key: "themeMode",
        type: "dropdown",
        label: "Appearance",
        description: "Follow LearnHarness appearance or lock interactive notebooks to light or dark mode.",
        value: state.settings.themeMode,
        disabled,
        options: [
          { value: "auto", label: "Auto" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ],
        onChange: value => save({ themeMode: value as ThemeMode }),
      },
      {
        key: "preferOverDemo",
        type: "toggle",
        label: "Prefer Marimo over built-in HTML demos",
        description: "Steer teaching and practice agents to use reactive Python visualizers instead of HTML demos.",
        value: state.settings.preferOverDemo,
        disabled,
        onChange: checked => save({ preferOverDemo: checked }),
      },
      {
        key: "includeCode",
        type: "toggle",
        label: "Show Python source drawer",
        description: "Allow expanding and copying the generated Python notebook source on inline visualizer cards.",
        value: state.settings.includeCode,
        disabled,
        onChange: checked => save({ includeCode: checked }),
      },
      {
        key: "sessionTtlSeconds",
        type: "dropdown",
        label: "Disconnected session retention",
        description: "How long idle Python kernels stay warm in memory after leaving a chat.",
        value: String(state.settings.sessionTtlSeconds),
        disabled,
        options: [1, 2, 5, 10].map(minutes => ({
          label: `${minutes} minute${minutes === 1 ? "" : "s"}`,
          value: String(minutes * 60),
        })),
        onChange: value => save({ sessionTtlSeconds: Number(value) }),
      },
    ];
  }

  const rowsHost = element(root, "div", "settings-rows");
  const settingsRows = ui.mountSettingsRows(rowsHost, { rows: buildRows(store.state) }, { signal });

  const runtime = element(root, "div", "runtime");
  const header = element(runtime, "div", "health");
  const labelWrap = element(header, "div", "info");
  element(labelWrap, "div", "runtime-label", "Python runtime");
  const version = element(labelWrap, "div", "muted");
  const badge = ui.mountBadge(element(header, "div", "slot"), { text: runtimeLabel(store.state.runtime) }, { signal });
  let busy = false;
  const restart = ui.mountButton(element(header, "div", "slot"), {
    label: "Restart",
    size: "sm",
    variant: "outline",
    async onClick() {
      if (busy || signal.aborted || !store.state.settings.trustLocalPython) return;
      busy = true;
      restart.update({ disabled: true });
      try {
        if (store.state.runtime.phase === "error") await store.ensureReady();
        else await store.restart(signal);
      } catch (error) {
        if (!signal.aborted) {
          progress.classList.add("lh-marimo-error");
          progress.textContent = message(error);
        }
      } finally {
        busy = false;
        if (!signal.aborted) restart.update({ disabled: !store.state.settings.trustLocalPython });
      }
    },
  }, { signal });

  const progress = element(runtime, "div", "muted");
  progress.setAttribute("role", "status");

  const pkgWrap = element(runtime, "div", "runtime-packages");
  let packagesExpanded = false;
  let installed: string[] = [];
  const renderPackages = (host: HTMLElement) => {
    const list = element(host, "div", "packages");
    for (const name of installed) element(list, "span", "chip", name);
    return () => list.remove();
  };
  const pkgDisclosure = ui.mountDisclosure(pkgWrap, {
    label: "0 installed packages",
    expanded: false,
    content: renderPackages,
    onChange(next) {
      packagesExpanded = next;
      pkgDisclosure.update({ expanded: packagesExpanded });
    },
  }, { signal });
  pkgWrap.hidden = true;

  const maintenance = element(root, "details", "maintenance");
  element(maintenance, "summary", "label", "Notebook maintenance");
  element(maintenance, "p", "muted", "Download a copy first. Turn off local Python to stop all kernels before maintenance.");
  const choose = element(maintenance, "select", "notebook-select");
  choose.setAttribute("aria-label", "Saved notebook to delete");
  const status = element(maintenance, "p", "muted");
  status.setAttribute("role", "status");
  let armed = "", changing = false, signature = "";
  function reset() {
    armed = ""; remove.textContent = "Delete…"; prune.textContent = "Keep last five revisions per notebook…"; status.textContent = "";
  }
  async function perform(kind: "prune" | "delete") {
    const state = store.state;
    if (signal.aborted || changing || state.loading || state.error || state.settings.trustLocalPython || state.runtime.phase !== "idle") return;
    const item = state.visualizers.find(v => v.id === choose.value);
    if (kind === "delete" && !item) return;
    const key = kind === "prune" ? "prune" : `${item!.id}/${item!.revision}`;
    if (armed !== key) {
      reset(); armed = key;
      status.textContent = kind === "prune" ? "Remove older revisions for all notebooks? Those older downloads will no longer work."
        : `Permanently remove “${item!.title}” and its revisions? This cannot be undone.`;
      (kind === "prune" ? prune : remove).textContent = "Confirm permanent removal"; return;
    }
    reset(); changing = true; draw(state);
    try {
      if (kind === "prune") {
        const r = await store.pruneRevisions(signal);
        status.textContent = `Removed ${r.removed}; retained ${r.retained}; errors ${r.errors}.`;
      } else {
        const r = await store.deleteVisualizer(item!.id, item!.revision, signal);
        status.textContent = r.errors ? `Removed from the library; ${r.errors} file(s) could not be unlinked.` : "Notebook removed.";
      }
    } catch (e) { if (!signal.aborted) status.textContent = message(e); }
    finally { changing = false; if (!signal.aborted) draw(store.state); }
  }
  const remove = button(maintenance, "Delete…", signal, () => void perform("delete"));
  const prune = button(maintenance, "Keep last five revisions per notebook…", signal, () => void perform("prune"));
  choose.addEventListener("change", reset, { signal });
  maintenance.addEventListener("toggle", () => { if (!maintenance.open) reset(); }, { signal });
  function draw(state: PluginStore["state"]) {
    const key = JSON.stringify(state.visualizers.map(v => [v.id,v.revision]));
    if (key !== signature) {
      const selected = choose.value; signature = key; choose.replaceChildren(); reset();
      for (const v of state.visualizers) element(choose, "option", "item", `${v.title} · r${v.revision} · ${v.id.slice(-6)}`).value = v.id;
      if (state.visualizers.some(v => v.id === selected)) choose.value = selected;
    }
    prune.disabled = changing || !state.loaded || state.loading || !!state.error || state.settings.trustLocalPython || state.runtime.phase !== "idle";
    remove.disabled = prune.disabled || !choose.value;
    if (prune.disabled && armed) reset();
  }
  store.subscribe(signal, state => {
    draw(state);
    retry.hidden = !state.error;
    loadError.textContent = state.error;
    settingsRows.update({ rows: buildRows(state) });

    const current = state.runtime;
    badge.update({ text: runtimeLabel(current) });
    restart.update({ disabled: busy || !state.settings.trustLocalPython, label: current.phase === "error" ? "Retry" : "Restart" });
    const envKind = current.packageManager === "pip" ? "Local Python (pip)"
      : current.packageManager === "uv" ? "Local uv"
      : "Local Python";
    version.textContent = current.marimoVersion
      ? `${envKind} environment · marimo ${current.marimoVersion}`
      : "Local Python environment (uses uv if available, otherwise Python + pip)";
    progress.textContent = current.error || current.progressMessage || (current.pendingPackages?.length ? "Packages staged. Restart to adopt them; live sessions will stop." : "");
    progress.classList.toggle("lh-marimo-error", !!current.error);

    const next = current.installedPackages;
    if (installed.length !== next.length || next.some((name, index) => name !== installed[index])) {
      installed = [...next];
      pkgWrap.hidden = installed.length === 0;
      pkgDisclosure.update({
        label: `${installed.length} installed package${installed.length === 1 ? "" : "s"}`,
        expanded: packagesExpanded && installed.length > 0,
        content: renderPackages,
      });
    }
  });

  signal.addEventListener("abort", () => root.remove(), { once: true });
}
