import type { PluginFrontendContext } from "learnharness-plugin-api";
import { registerSaddleRenderer } from "./assessment/frontend.ts";
import { TOOL_NAMES } from "./contract.ts";
import { toolRenderer } from "./ui-card.ts";
import { renderSettings } from "./ui-settings.ts";
import { PluginStore } from "./ui-state.ts";

export function activate(ctx: PluginFrontendContext) {
  if (ctx.signal.aborted) return;
  if (typeof ctx.registerQuestionRenderer === "function") registerSaddleRenderer(ctx);
  const store = new PluginStore(ctx);
  for (const name of [TOOL_NAMES.visualize, TOOL_NAMES.update]) ctx.registerToolRenderer(toolRenderer(name, store, ctx.ui));
  ctx.registerSettings((container, signal) => renderSettings(container, signal, store, ctx.ui));
}
