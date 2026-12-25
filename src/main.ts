import type { PluginFrontendContext } from "learnharness-plugin-api";
import { TOOL_NAMES } from "./contract.ts";
import { toolRenderer } from "./ui-card.ts";
import { renderSettings } from "./ui-settings.ts";
import { PluginStore } from "./ui-state.ts";
import { dropParked } from "./ui-keepalive.ts";

export function activate(ctx: PluginFrontendContext) {
  if (ctx.signal.aborted) return;
  const store = new PluginStore(ctx);
  ctx.signal.addEventListener("abort", dropParked, { once: true });
  for (const name of [TOOL_NAMES.visualize, TOOL_NAMES.update]) ctx.registerToolRenderer(toolRenderer(name, store, ctx.ui, ctx.app?.openSettings));
  ctx.registerSettings((container, signal) => renderSettings(container, signal, store, ctx.ui));
}
