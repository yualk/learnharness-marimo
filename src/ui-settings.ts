import type { PluginSettingsRow, PluginUi } from "learnharness-plugin-api";
import type { ThemeMode } from "./contract.ts";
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
    return [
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
      if (busy || signal.aborted) return;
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
        if (!signal.aborted) restart.update({ disabled: false });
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

  store.subscribe(signal, state => {
    retry.hidden = !state.error;
    loadError.textContent = state.error;
    settingsRows.update({ rows: buildRows(state) });

    const current = state.runtime;
    badge.update({ text: runtimeLabel(current) });
    restart.update({ label: current.phase === "error" ? "Retry" : "Restart" });
    const envKind = current.packageManager === "pip" ? "Local Python (pip)"
      : current.packageManager === "uv" ? "Local uv"
      : "Local Python";
    version.textContent = current.marimoVersion
      ? `${envKind} environment · marimo ${current.marimoVersion}`
      : "Local Python environment (uses uv if available, otherwise Python + pip)";
    progress.textContent = current.error || current.progressMessage;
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
