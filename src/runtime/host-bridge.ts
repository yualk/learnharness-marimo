// Embedded iframe stylesheet and DOM/Plotly/widget coordination bridge.
export const BRIDGE_HTML_PY = String.raw`BRIDGE_HTML = r'''<style>
:root{color-scheme:light;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;--content-width:100%!important;--content-width-medium:100%!important;--lh-bg:#fcfcfa;--lh-fg:#18181b;--lh-muted:#f1f2f3;--lh-muted-fg:#52525b;--lh-border:#d8dadd;--lh-tangle:#1d4ed8;--lh-tangle-border:rgba(29,78,216,.5);--lh-body:var(--lh-sans,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif)}
:root.dark{color-scheme:dark;--lh-bg:#141414;--lh-fg:#e8eaed;--lh-muted:#222428;--lh-muted-fg:#b4bac4;--lh-border:#393c41;--lh-tangle:#60a5fa;--lh-tangle-border:rgba(96,165,250,.55)}
.lh-embed :is(.marimo-watermark,#marimo-footer,[data-testid=marimo-logo],[data-testid=marimo-badge],[data-testid=notebook-actions-dropdown],[data-testid=app-config-button],[aria-label="App menu"]){display:none!important}
.vega-actions-wrapper,.vega-actions,details[title="Click to view actions"]{display:none!important}
html.lh-embed,.lh-embed body,.lh-embed #root,.lh-embed #App{background:var(--lh-bg)!important;color:var(--lh-fg)!important;font-family:var(--lh-body);font-variant-numeric:tabular-nums}
.lh-embed,.lh-embed *{scrollbar-width:thin;scrollbar-color:var(--lh-border) transparent}
.lh-embed #App{padding:.9rem 1.25rem 1rem!important;max-width:100%!important}
.lh-embed #App{
&>div{width:100%!important;max-width:var(--lh-stage,100%)!important;margin-inline:auto!important;padding:0!important;min-width:0}
&>div>.pb-24{padding-bottom:0!important}
& .marimo-cell{background:transparent!important}
& :is(.markdown,p,li,h1,h2,h3){font-family:var(--lh-body);color:inherit}
& :is(h1,h2,h3){font-weight:600;letter-spacing:-.02em;line-height:1.25;text-wrap:balance}
& h1{font-size:1.4rem}
& h2{font-size:1.18rem}
& h3{font-size:1.04rem}
& :is(h1,h2,h3):first-child{margin-top:0}
& :is(h1,h2,h3):last-child{margin-bottom:0}
& :is(p,li){line-height:1.62;max-inline-size:74ch;text-wrap:pretty}
& :is(code,pre){font-family:var(--lh-mono,ui-monospace,Consolas,monospace)}
& [data-lh-pane] pre{white-space:pre-wrap;overflow-wrap:anywhere}
& :not(pre)>code{background:var(--lh-muted);color:var(--lh-fg);padding:.1em .3em;border-radius:.25em;font-size:.9em}
}
.lh-embed .katex,marimo-tex{color:inherit}
.lh-embed .katex-display,marimo-tex .katex-display{margin:.45rem 0 .65rem!important;padding:.2rem 0!important;background:transparent!important;border:0!important;overflow:visible!important}
.lh-embed .katex-display .katex,marimo-tex .katex-display .katex{font-size:1.85rem!important}
.lh-embed [data-lh-pane=left] marimo-ui-element:has(>:is(marimo-slider,marimo-range-slider)),.lh-embed [data-lh-pane=left] :is(marimo-slider,marimo-range-slider){display:block!important;width:100%!important}
.lh-embed #vg-tooltip-element{background:var(--lh-bg);color:var(--lh-fg);border-color:var(--lh-border);font-family:var(--lh-body)}
.lh-embed #vg-tooltip-element td.key{color:var(--lh-muted-fg)}
.lh-embed marimo-button[data-kind*=neutral] button,.lh-embed button[data-kind*=neutral]{background:var(--lh-muted)!important;color:var(--lh-fg)!important;border-color:var(--lh-border)!important;box-shadow:none!important}
.lh-embed marimo-button[data-kind*=neutral] button:hover,.lh-embed button[data-kind*=neutral]:hover{background:color-mix(in srgb,var(--lh-muted),var(--lh-fg) 8%)!important}
.lh-embed .output-area{overflow-x:auto}
.lh-embed .output-area:has(marimo-tex,.katex-display){overflow:visible!important}
.lh-embed [style*="flex: 1 1 0%"][style*="min-width: 0px"]>[style*="flex-flow: column"]{min-width:0}
.lh-embed [data-lh-pane]{container:lh-pane / inline-size}
:where(.lh-embed [data-lh-pane]) dl[style*=auto-fit]{gap:.625rem 1rem!important;grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr))!important}
.lh-embed dl[style*=auto-fit] dd{transition:color .22s ease}
.lh-embed dl[style*=auto-fit] dd.lh-metric-live{color:color-mix(in srgb,var(--lh-fg) 82%,var(--lh-tangle))}
@media(prefers-reduced-motion:reduce){.lh-embed dl[style*=auto-fit] dd{transition:none}
}
@container lh-pane (width < 35rem){dl[style*=auto-fit]:has(>:nth-child(4):last-child){grid-template-columns:repeat(2,minmax(0,1fr))!important}
}
@container lh-pane (width < 26rem){dl[style*=auto-fit]:has(>:nth-child(3):last-child){grid-template-columns:1fr!important}
}
@container lh-pane (17rem <= width < 44rem){dl[style*=auto-fit]:has(>:nth-child(5):last-child){grid-template-columns:repeat(3,minmax(0,1fr))!important}
}
@container lh-pane (26rem <= width < 53rem){dl[style*=auto-fit]:has(>:nth-child(6):last-child){grid-template-columns:repeat(3,minmax(0,1fr))!important}
}
@media(min-width:781px){.lh-embed #App>div:has([data-lh-pane]){max-width:1600px!important}
.lh-embed #App .flex.flex-col:has(>.marimo-cell [data-lh-pane=left]):has(>.marimo-cell [data-lh-pane=right]){display:grid!important;grid-template-columns:fit-content(54%) minmax(0,1fr);column-gap:clamp(1.25rem,2vw,2rem);row-gap:.6rem;align-items:start!important;>.marimo-cell{grid-column:1 / -1;min-width:0}
>.marimo-cell:not(:has(.output-area *)){display:none!important}
>.marimo-cell:has([data-lh-pane=left]){grid-column:1;width:auto;max-width:100%}
>.marimo-cell:has([data-lh-pane=right]){grid-column:2;min-width:0}
}
.lh-embed [data-lh-pane=left]{width:clamp(19rem,38vw,38rem)}
}
@media(max-width:780px){.lh-embed [data-lh-pane]{width:100%!important}
}
@media(min-width:480px)and (max-width:780px){.lh-embed [data-lh-pane=left]:not(:has(marimo-anywidget,marimo-form,marimo-code-editor,marimo-plotly,marimo-image-comparison)){>[style*="flex-flow: column"]{flex-flow:row wrap!important;align-items:center!important;column-gap:1.5rem!important;>*{flex:0 1 auto;min-width:0}
>:is(:has(>marimo-slider,>marimo-range-slider,>marimo-number,>marimo-dropdown,>marimo-radio),.markdown,[style*="display: flex"]){display:block;flex:1 1 14rem!important}
>[style*="display: flex"]{display:flex!important}
}
}
}
@media(min-width:561px){.lh-embed :is([style*="flex-flow: row"],[style*="flex-flow: wrap"]):has(marimo-anywidget,marimo-matrix):not(:has(marimo-plotly,canvas,img)){justify-content:center!important;column-gap:4.5rem!important}
}
@media(max-width:560px){.lh-embed [style*="flex-flow: row"]:has(>marimo-ui-element>marimo-anywidget){flex-wrap:wrap!important;justify-content:center!important}
}
.lh-embed [style*="flex-flow: row"]:has(>marimo-ui-element>marimo-button){flex-wrap:wrap!important}
.lh-embed marimo-ui-element:has(>marimo-button){flex:0 0 auto}
@media(min-width:781px){.lh-embed [data-lh-pane=left]>:is([style*="flex-flow: row"],[style*="flex-flow: wrap"]):has(>marimo-ui-element>marimo-anywidget){flex-flow:column nowrap!important;align-items:flex-start!important;justify-content:flex-start!important;gap:1rem!important}
}
html.lh-inline{min-height:0!important;height:auto!important;overflow-y:auto!important;scrollbar-gutter:stable}
html.lh-inline body,html.lh-inline body[data-scroll-locked],html.lh-inline #root,html.lh-inline #App{min-height:0!important;height:auto!important;overflow:visible!important;margin-right:0!important;padding-right:0!important}
html.lh-inline body[data-scroll-locked]{position:static!important}
</style><style id="lh-widget-styles">
html.lh-embed,.lh-embed body,.lh-embed .marimo,:host,:host .marimo{--background:var(--lh-bg)!important;--foreground:var(--lh-fg)!important;--card:var(--lh-bg)!important;--card-foreground:var(--lh-fg)!important;--popover:var(--lh-bg)!important;--popover-foreground:var(--lh-fg)!important;--muted:var(--lh-muted)!important;--muted-foreground:var(--lh-muted-fg)!important;--accent:color-mix(in srgb,var(--lh-muted),var(--lh-fg) 10%)!important;--accent-foreground:var(--lh-fg)!important;--primary:var(--lh-tangle)!important;--primary-foreground:var(--lh-bg)!important;--secondary:var(--lh-muted)!important;--secondary-foreground:var(--lh-fg)!important;--border:var(--lh-border)!important;--input:var(--lh-border)!important;--sage-1:var(--lh-bg);--sage-2:var(--lh-muted);--sage-3:var(--lh-muted);--sage-4:color-mix(in srgb,var(--lh-muted),var(--lh-border) 35%);--sage-5:color-mix(in srgb,var(--lh-muted),var(--lh-border) 65%);--sage-6:var(--lh-border);--sage-7:var(--lh-border);--sage-8:color-mix(in srgb,var(--lh-border),var(--lh-muted-fg) 45%);--sage-9:color-mix(in srgb,var(--lh-border),var(--lh-muted-fg) 70%);--sage-10:var(--lh-muted-fg);--sage-11:var(--lh-muted-fg);--sage-12:var(--lh-fg)}
:is(.lh-lenses,marimo-tabs,.lh-codelab,.lh-code-lab,marimo-code-editor,marimo-form){display:block;min-width:0;max-width:100%;box-sizing:border-box}
:host(marimo-form) marimo-ui-element:has(>marimo-code-editor),:host(marimo-form) marimo-code-editor{display:block!important;width:100%!important;min-width:0!important}
:is(.lh-lenses,marimo-tabs,:host(marimo-tabs)){[role=tablist]{display:flex;gap:.75rem;height:auto;overflow-x:auto;background:transparent;border:0;border-bottom:1px solid var(--lh-border);border-radius:0;padding:0}
[role=tab]{flex:none;padding:.5rem .25rem;color:var(--lh-muted-fg);background:transparent;border:0;border-bottom:2px solid transparent;border-radius:0;box-shadow:none;&[aria-selected=true]{color:var(--lh-fg);border-color:var(--lh-tangle)}
}
}
:is(.lh-codelab,.lh-code-lab,marimo-code-editor,:host(marimo-code-editor)){.cm-editor{min-width:0;max-width:100%;width:100%;border:1px solid var(--lh-border);border-radius:.375rem}
.cm-scroller{overflow-x:hidden!important;overflow-y:auto;font:.8125rem/1.55 ui-monospace,Consolas,monospace}
.cm-content{flex:1 1 0!important;width:0!important;min-width:0!important}
:is(.cm-content,.cm-line){white-space:pre-wrap!important;overflow-wrap:anywhere!important;word-break:break-word!important;max-width:100%!important;min-width:0!important;box-sizing:border-box!important}
}
:is([style*="flex-flow: wrap"],[style*="flex-direction: row"]):has(>:is(div,marimo-ui-element) marimo-tabs){align-items:flex-end!important}
:is(marimo-tabs,:host(marimo-tabs)) marimo-ui-element:has(>marimo-plotly){display:block!important;width:100%!important;min-width:0!important}
:is(marimo-stat,marimo-callout-output,marimo-image-comparison,marimo-matrix,marimo-table,marimo-anywidget),:is(.latex-tangle__stage,.latex-tangle__formula,.formula-animation__stage,.formula-animation__slot,.formula-animation__formula,.formula-animation__controls,.circular-slider-wrapper,.griddraw,.gd-toolbar,.heatmap-select,.admonition,audio,img-comparison-slider),:is([style*="flex-direction: row"],[style*="flex-direction:row"])>:not(.latex-tangle,.formula-animation){min-width:0!important;max-width:100%;box-sizing:border-box}
:is([style*="flex-flow: wrap"],[style*="flex-direction: row"])>:is(div:has(>marimo-ui-element>marimo-plotly),marimo-ui-element:has(>marimo-plotly)){min-width:0;max-width:100%;flex:1 1 0;@media(max-width:640px){flex:1 1 100%!important}
}
:is([style*="flex-flow: wrap"],[style*="flex-wrap: wrap"])>:is(div:has(>marimo-ui-element>marimo-plotly),marimo-ui-element:has(>marimo-plotly)){min-width:min(100%,22.5rem)!important}
@media(max-width:640px){[style*="flex-direction: row"]:has(>div>marimo-ui-element>marimo-plotly,>marimo-ui-element>marimo-plotly){flex-wrap:wrap!important}
}
marimo-plotly{display:block!important;width:100%;min-width:0;container-type:inline-size}
marimo-plotly.lh-single-plot{max-width:100%}
marimo-plotly.lh-managed{height:var(--lh-plot-height)!important;min-height:var(--lh-plot-height)!important;flex-shrink:0}
:host(marimo-plotly.lh-managed) :is(.js-plotly-plot,.plot-container,.svg-container){height:var(--lh-plot-height)!important}
:host(marimo-plotly.lh-square-center) .js-plotly-plot{margin-inline:auto!important}
marimo-plotly{position:relative}
.lh-smooth-compare{max-height:min(var(--lh-board-height,440px),540px)!important}
.lh-view{position:absolute;inset:0 0 auto auto;z-index:30;display:flex;gap:2px;opacity:.6;transition:opacity .12s ease}
.lh-play{display:inline-grid;flex:none;place-items:center;vertical-align:middle;width:1.5rem;height:1.5rem;margin:-.25rem 0;padding:0;border:0;border-radius:50%;background:transparent;color:var(--lh-muted-fg);cursor:pointer}
.lh-play:hover,.lh-play[aria-pressed=true]{background:var(--lh-muted);color:var(--lh-fg)}
.lh-play:focus-visible{outline:2px solid var(--lh-tangle);outline-offset:1px}
.lh-play svg{width:.8rem;height:.8rem;fill:currentColor}
.three-widget-container>.lh-view{inset:.4rem .4rem auto auto}
.lh-view:is(:hover,:focus-within){opacity:1}
.lh-view button{display:grid;place-items:center;width:1.75rem;height:1.75rem;padding:0;border:0;border-radius:.375rem;cursor:pointer;background:color-mix(in srgb,var(--lh-muted) 82%,transparent);color:var(--lh-fg)}
.lh-view button:hover{background:var(--lh-border)}
.lh-view button:focus-visible{outline:2px solid var(--lh-tangle);outline-offset:1px}
.lh-view svg{width:1rem;height:1rem;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.dd-scatter-container{--dd-bg-color:transparent!important;--dd-svg-bg:color-mix(in srgb,var(--lh-muted) 45%,var(--lh-bg))!important;--dd-text-color:var(--lh-fg)!important;--dd-border-color:var(--lh-border)!important;--dd-svg-border:1px solid var(--lh-border)!important;--dd-svg-border-radius:.5rem!important;--dd-input-bg:light-dark(#71717a,#64748b)!important;padding:0!important}
.dd-scatter-container .dd-scatter-controls{flex-direction:row!important}
:is(.dd-scatter-container,:host(marimo-anywidget)) input[type=range]:not([style*="opacity:0"]):not([style*="opacity: 0"]){-webkit-appearance:none!important;appearance:none!important;cursor:pointer;height:6px!important;border-radius:999px!important;border:0!important;background:light-dark(#71717a,#64748b)!important;accent-color:var(--lh-tangle)!important;&::-webkit-slider-runnable-track{height:6px!important;border-radius:999px!important;background:light-dark(#71717a,#64748b)!important}
&::-webkit-slider-thumb{-webkit-appearance:none!important;appearance:none!important;width:14px!important;height:14px!important;margin-top:-4px!important;border-radius:50%!important;background:var(--lh-tangle)!important;border:2px solid var(--lh-bg)!important;box-shadow:0 0 0 1px var(--lh-tangle)!important}
&::-moz-range-track{height:6px!important;border-radius:999px!important;background:light-dark(#71717a,#64748b)!important}
&::-moz-range-thumb{width:14px!important;height:14px!important;border-radius:50%!important;background:var(--lh-tangle)!important;border:2px solid var(--lh-bg)!important;box-shadow:0 0 0 1px var(--lh-tangle)!important}
}
.pc-wrapper,.pc-wrapper .hip_thm--dark,.pc-wrapper .hip_thm--light{--pc-bg:var(--lh-bg)!important;--pc-bg-secondary:var(--lh-muted)!important;--pc-border:var(--lh-border)!important;--pc-text:var(--lh-fg)!important;--pc-text-muted:var(--lh-muted-fg)!important;--pc-focus:var(--lh-tangle)!important;background:transparent!important;color:var(--lh-fg)!important}
.pc-wrapper .pplot-root{>svg{position:absolute;inset:0;z-index:2;overflow:visible}
& svg{.tick text{font-size:12px;paint-order:stroke fill;stroke:var(--lh-bg);stroke-width:3px;stroke-linejoin:round}
& g :is(line,path.domain){stroke:color-mix(in srgb,var(--lh-fg) 72%,transparent)!important;stroke-width:2px!important}
.tick line{stroke:color-mix(in srgb,var(--lh-fg) 58%,transparent)!important;stroke-width:1.5px!important}
& text{fill:var(--lh-fg)!important;font-weight:500;text-shadow:0 1px 2px var(--lh-bg),1px 0 2px var(--lh-bg),-1px 0 2px var(--lh-bg),0 -1px 2px var(--lh-bg)!important}
& rect.overlay{fill:color-mix(in srgb,var(--lh-fg) 7%,transparent)!important;stroke:color-mix(in srgb,var(--lh-border) 75%,transparent)!important;stroke-width:1px!important;rx:4px}
& rect.overlay:hover{fill:color-mix(in srgb,var(--lh-tangle) 16%,transparent)!important;stroke:var(--lh-tangle)!important}
}
}
:host(marimo-tex) .katex-display{margin:.45rem 0 .65rem!important;padding:.2rem 0!important;background:transparent!important;border:0!important;overflow:visible!important}
:host(marimo-tex) .katex-display .katex{font-size:calc(1.85rem * var(--lh-tex-scale,1))!important}
:host(marimo-tex) .katex-display[data-lh-wrap] .katex-html{white-space:normal!important}
.js-plotly-plot:not(:has(.modebar)) .draglayer .drag:not(.nsewdrag){pointer-events:none!important}
@container (max-width: 480px){.js-plotly-plot:has(.subplot.xy2,.subplot.x2y2) .annotation-text{font-size:clamp(10px,3.4cqi,14px)!important}
}
:is([style*="flex-direction: row"],[style*="flex-direction:row"]):has(>marimo-stat,>div>marimo-stat){align-items:stretch!important}
:is([style*="flex-direction: row"],[style*="flex-direction:row"])>div:has(>marimo-stat:only-child){display:flex}
marimo-stat,marimo-stat .text-card-foreground,:host(marimo-stat) .text-card-foreground{display:block;flex:1;min-width:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
:is(marimo-stat,:host(marimo-stat)) .text-card-foreground{height:100%;box-sizing:border-box;padding:clamp(.75rem,3vw,1.5rem)}
:is(marimo-stat,:host(marimo-stat)) p.flex{align-items:center;min-height:1.25rem;white-space:normal}
:is(marimo-stat,:host(marimo-stat)) p.flex svg{flex:none}
.admonition{background:var(--lh-muted)!important;color:var(--lh-fg)!important;overflow-wrap:anywhere;border:1px solid var(--lh-border)!important;border-inline-start-width:3px!important}
.admonition.neutral{--admonition-heading-color:var(--lh-muted-fg)!important}
.admonition:is(.info,.success,.warning,.danger){border-inline-start-color:var(--admonition-heading-color)!important}
marimo-table{display:block;overflow-x:auto;inline-size:100%}
marimo-ui-element:has(>marimo-matrix){display:block;min-width:0;max-width:100%}
marimo-matrix{display:block;width:100%;overflow:visible!important}
:host(marimo-matrix){>*,[class*=overflow]{overflow:visible!important;max-height:none!important}
& table{border-collapse:collapse!important;border-spacing:0!important;margin-inline:auto;zoom:var(--lh-matrix-scale,1)}
& td{min-width:5rem!important;height:2.9rem!important;padding:.35rem .5rem!important;box-sizing:border-box;font-size:1.2rem!important;font-weight:600!important;font-variant-numeric:tabular-nums;&[aria-valuenow]{color:var(--lh-tangle)!important;background-color:color-mix(in srgb,currentColor 10%,transparent)}
&[aria-valuenow^="-"]{color:light-dark(#be185d,#f472b6)!important}
&[aria-valuenow="0"]{color:var(--lh-muted-fg)!important;background-color:transparent}
&[aria-valuenow]:hover{background-color:color-mix(in srgb,currentColor 20%,transparent)}
&.bracket-l:before{border-left-width:2.5px!important}
&.bracket-r:after{border-right-width:2.5px!important}
}
& input{font-size:1.2rem!important;font-weight:600!important}
}
.matrix-container.edgedraw .label{paint-order:stroke;stroke:var(--lh-bg);stroke-width:4.5px;stroke-linejoin:round;font-weight:600}
.matrix-container.edgedraw .link{stroke-opacity:.55}
.griddraw button:is([title="Toggle theme"],[aria-label="Toggle theme"]){display:none!important}
:host(:is(marimo-slider,marimo-range-slider)){.text-xs.text-muted-foreground{min-width:4.5ch;text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap;flex:0 0 auto;font-size:.875rem!important;font-weight:500;color:var(--lh-fg)!important}
.bg-blue-500{background-color:var(--lh-tangle)!important}
.border-blue-500{border-color:var(--lh-tangle)!important}
}
:host(marimo-range-slider) .text-xs.text-muted-foreground{min-width:9ch}
:host(:is(marimo-slider,marimo-range-slider):not([data-full-width="true"])) .gap-2>[data-orientation=horizontal]{width:clamp(9rem,32vw,24rem)}
:host-context(:is([style*="flex-flow: row"],[style*="flex-flow: wrap"])) .mo-label .gap-2>[data-orientation=horizontal][data-orientation]{width:9rem}
:host-context([data-lh-pane="left"]) .mo-label{display:flex!important;flex-direction:column!important;align-items:stretch!important;width:100%!important;gap:.35rem!important;padding-right:0!important;>[part=label]{font-size:.84rem;color:var(--lh-muted-fg);line-height:1.3}
>:last-child{display:flex!important;align-items:center!important;width:100%!important;gap:.65rem!important;>:first-child{flex:1 1 auto!important;width:100%!important;min-width:0!important}
}
}
:host(marimo-table){& table{min-inline-size:100%;font-size:.875rem;font-variant-numeric:tabular-nums}
& th{font-size:.8125rem;font-weight:600;color:var(--lh-fg);border-bottom:1px solid var(--lh-border);padding:.5rem .75rem}
& td{padding:.5rem .75rem;line-height:1.45;color:var(--lh-fg);border-bottom:1px solid color-mix(in srgb,var(--lh-fg) 10%,transparent)}
.rounded-md>.border-b.h-10:has(>.ml-auto:only-child),.border-t:has(>.justify-end):not(:has(button,input,select)){display:none!important}
& tbody tr:hover{background:color-mix(in srgb,var(--lh-fg) 4%,transparent)}
:is(td:focus,td:focus-within,td[data-state=open],td[data-selected],td[aria-selected=true],tr[data-state=selected] td){background:color-mix(in srgb,var(--lh-tangle) 16%,var(--lh-bg))!important;color:var(--lh-fg)!important}
:is([role=menu],[data-radix-popper-content-wrapper]>*){background:var(--lh-bg)!important;color:var(--lh-fg)!important;border-color:var(--lh-border)!important}
}
:host(marimo-button) button,:host(marimo-button) button *{white-space:nowrap}
:host(marimo-button:is([data-kind*="neutral"],:not([data-kind]))) button{background:var(--lh-muted)!important;color:var(--lh-fg)!important;border-color:var(--lh-border)!important;box-shadow:none!important;&:hover{background:color-mix(in srgb,var(--lh-muted),var(--lh-fg) 8%)!important}
}
:host(marimo-vega) :is(.vega-actions-wrapper,.vega-actions,details[title="Click to view actions"],.vega-embed>details){display:none!important}
:host(marimo-anywidget){display:block;max-width:100%}
marimo-callout-output,marimo-image-comparison,marimo-anywidget{display:block;max-width:100%}
marimo-ui-element:has(>marimo-anywidget){display:block;max-width:100%;min-width:0}
audio{display:block;width:100%;height:54px;color-scheme:inherit}
:host(marimo-image-comparison) img-comparison-slider{display:block !important;width:100% !important;max-width:100%}
:host(marimo-image-comparison)>div,:host(marimo-image-comparison) img-comparison-slider{min-height:var(--lh-img-compare-height,0px)}
:host(marimo-image-comparison) img-comparison-slider>img{display:block;width:100%;max-width:100%;height:auto!important;object-fit:contain}
.gd-canvas,.circular-slider-svg{box-sizing:border-box;max-width:100%;height:auto!important}
.latex-tangle,.formula-animation{min-width:min(100%, 260px);max-width:100%;box-sizing:border-box;color-scheme:inherit!important;font-family:var(--lh-body)!important;--lt-stage:var(--lh-muted)!important;--lt-surface:var(--lh-bg)!important;--lt-line:var(--lh-border)!important;--lt-ink:var(--lh-fg)!important;--lt-muted:var(--lh-muted-fg)!important;--fa-stage:var(--lh-muted)!important;--fa-surface:var(--lh-bg)!important;--fa-line:var(--lh-border)!important;--fa-ink:var(--lh-fg)!important;--fa-muted:var(--lh-muted-fg)!important;--fa-box-bg:var(--lh-bg)!important;--fa-box-ink:var(--lh-fg)!important;--fa-btn-bg:var(--lh-bg)!important;--fa-btn-hover:var(--lh-border)!important}
.latex-tangle__stage{grid-template-columns:minmax(0,1fr);min-height:0!important;padding:2px clamp(8px,1.5vw,18px)!important;border:0!important;background:none!important}
.latex-tangle__formula [data-tangle-param]{border-bottom:2px dotted color-mix(in srgb,currentColor 65%,transparent)}
.latex-tangle__footer{min-height:0!important;padding:0!important;justify-content:center!important}
.latex-tangle__reset{background:none!important;color:var(--lh-muted-fg)!important;font-weight:500!important}
.latex-tangle__formula{font-size:1.85rem!important}
.latex-tangle__formula .katex{font-size:calc(1em * var(--lh-tex-scale,1))!important}
.formula-animation__formula{font-size:clamp(1.05rem,2.2vw,1.8rem)!important}
.formula-animation__controls{flex-wrap:wrap}
.circular-slider-wrapper{--cs-track:var(--lh-border)!important;--cs-text:var(--lh-fg)!important;--cs-handle:var(--lh-bg)!important}
.circular-slider-wrapper :is(.circular-slider-title,.circular-slider-label){white-space:normal;overflow-wrap:anywhere}
.griddraw{--gd-panel:var(--lh-muted)!important;--gd-bg:var(--lh-bg)!important;--gd-panel-border:var(--lh-border)!important;--gd-button:var(--lh-bg)!important;--gd-button-hover:var(--lh-border)!important;--gd-text:var(--lh-fg)!important;--gd-ink:var(--lh-fg)!important;--gd-grid:var(--lh-border)!important}
.heatmap-select{--hs-bg:var(--lh-bg)!important;--hs-tick:var(--lh-fg)!important;--hs-label:var(--lh-fg)!important;--hs-frame:var(--lh-border)!important}
.heatmap-select,div[style*=inline-block]:has(>canvas:only-child),.griddraw{max-width:100%;box-sizing:border-box;overflow-x:auto}
:host(marimo-anywidget) div:has(>.heatmap-select:only-child,>.griddraw:only-child),:host(marimo-anywidget) div:has(>div[style*=inline-block]:only-child>canvas:only-child){text-align:center}
:host(marimo-anywidget) :is(.heatmap-select,.griddraw){text-align:start}
.tangle-value,.tangle-input,.tangle-choice{color:var(--lh-tangle)!important;border-bottom-color:var(--lh-tangle-border)!important}
</style><script>
(()=>{try{localStorage.removeItem("MathJax-Menu-Settings")}catch{}
window.MathJax=Object.assign(window.MathJax||{},{options:{enableMenu:!1,enableAssistiveMml:!1,enableExplorer:!1,enableComplexity:!1,enableEnrichment:!1,menuOptions:{settings:{renderer:"SVG",assistiveMml:!1,explorer:!1,collapsible:!1,autocollapse:!1}}}});
const m=document.documentElement,B=new URLSearchParams(location.search);
B.get("embed")==="true"&&m.classList.add("lh-embed"),B.get("inline")==="1"&&m.classList.add("lh-inline");
const Y="marimo-tabs, marimo-form",H=(r,a=document)=>{
const c=[],l=i=>{if(i?.querySelectorAll){for(const u of i.querySelectorAll(r))c.push(u);
for(const u of i.querySelectorAll(Y))u.shadowRoot&&l(u.shadowRoot)}};return l(a),a.matches?.(Y)&&l(a.shadowRoot),c};let p={expanded:!1,availableHeight:0};
const me={bg:"bg",fg:"fg",border:"border",muted:"muted",mutedFg:"muted-fg"},
K=r=>{const a=r.dark,c=a?"dark":"light";m.dataset.theme=c,m.style.colorScheme=c;
for(const l of[m,document.body])l&&(l.classList.toggle("dark",a),l.classList.toggle("dark-theme",a));
document.body&&(document.body.dataset.vscodeThemeKind="vscode-"+c);
for(const[l,i]of Object.entries(me)){const u=r[l];
typeof u=="string"&&CSS.supports("color",u)?m.style.setProperty("--lh-"+i,u):m.style.removeProperty("--lh-"+i)}
for(const[l,i]of[["sans",r.fontSans],["mono",r.fontMono]])typeof i=="string"&&/^[\w "'.,-]{1,512}$/.test(i)&&CSS.supports("font-family",i)?m.style.setProperty("--lh-"+l,i):m.style.removeProperty("--lh-"+l)};let R={dark:B.get("theme")==="dark"};K(R);
const y=window!==parent,V=document.referrer&&new URL(document.referrer).origin,
Z=r=>!y||r.source!==parent||V&&V!=="null"&&r.origin!==V?!1:!r.origin||r.origin==="null"||/^(?:app|file):\/\//.test(r.origin)||/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(r.origin);
addEventListener("message",r=>{const a=r.data;
!Z(r)||a?.type!=="lh-marimo-theme"||typeof a.dark!="boolean"||(R=a,K(R))});
const E=r=>{const a=String(r||"").slice(-1500);
!y||!a||/ResizeObserver loop/i.test(a)||d.post({type:"lh-marimo-error",message:a})};
addEventListener("error",r=>E(r.message)),addEventListener("unhandledrejection",r=>E(r.reason));let f=!1,M=!1;
const d=window.__lhB={deep:H,report:E,layoutMode:p,get isParked(){return f},post(r){parent.postMessage(r,"*")}},
ee=()=>{K(R),y&&d.post({type:"lh-marimo-ready"});let r=document.getElementById("App");const a=m.classList.contains("lh-inline");let c=!1,l=!1,i=0,u=0;
const W='.animate-spin, .animate-pulse, .spinner, .loading, .running-app-icon, .lucide-hourglass, [role="progressbar"], [aria-busy="true"], [data-testid*="loading"]',
$=e=>!e.closest("style, script, "+W)&&e.getBoundingClientRect().height>=16&&e.checkVisibility({visibilityProperty:!0,opacityProperty:!0});let b=!1;
const D='[data-testid="disconnected-indicator"], .disconnected-gradient, [aria-label="App disconnected"], [aria-label="Reconnect to app"]',U='[role="alert"], [role="dialog"], [role="status"], .marimo-error, h1, h2',
L=e=>e&&!e.closest(".marimo-cell")&&/kernel not found/i.test(e.textContent)&&e.checkVisibility(),
te=e=>{if(!y||b)return;let t,n;const o=s=>(t=s.matches?.(D)||s.querySelector?.(D),n=!t&&(L(s.closest?.(U))||[...s.querySelectorAll?.(U)??[]].some(L)),t||n);
if(!e?.length)o(document);else for(const s of e){const h=s.target?.nodeType===3?s.target.parentElement:s.target;if(h?.matches?.(D)){t=!0;break}
if(h&&(L(h.closest?.(U))||h.childElementCount<3&&/^kernel not found[.!]?$/i.test(h.textContent.trim())&&L(h))){n=!0;break}
for(const N of s.addedNodes)if(N.nodeType===1&&(o(N)||N.childElementCount<3&&(n=L(N))))break;if(t||n)break}
!t&&!n||(b=!0,J(),d.post({type:"lh-marimo-disconnected",reason:n?"Kernel not found":"App disconnected"}))},
re=e=>{const t=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
for(let n;n=t.nextNode();){const o=n.data.trim();
if(o&&!/^(?:loading|running|connecting|initializing|kernel not found|app disconnected|[⌛⏳]\uFE0F?)(?:[.…]+)?$/i.test(o)&&n.parentElement&&$(n.parentElement))return!0}return!1},
ne=e=>{const t=e.shadowRoot;if(!t)return!1;
const n=e.localName==="marimo-plotly"?".main-svg":e.localName==="marimo-vega"?"canvas, svg":'canvas, svg, input, button, select, [role="slider"], img, a, [tabindex]';for(const o of t.querySelectorAll(n))if($(o))return!0;return e.localName==="marimo-anywidget"&&re(t)};let j;
const oe=e=>{const t=e.shadowRoot;t?(j??=new MutationObserver(g),j.observe(t,{childList:!0,subtree:!0,characterData:!0,attributes:!0})):customElements.get(e.localName)?O.observe(e):customElements.whenDefined(e.localName).then(g)},
ie=()=>{if(b||r.getBoundingClientRect?.().height<16||document.querySelector?.('.running-app-icon, [data-testid="loading-indicator"]'))return!1;const e=r.querySelectorAll('.marimo-cell, [id^="cell-"]');let t=!1,n=!1;
for(const o of e)for(const s of H("marimo-plotly, marimo-vega, marimo-anywidget",o))if(s.checkVisibility()){if(ne(s)){n=!0;continue}t=!0,oe(s)}
if(t||a&&!P&&([...r.querySelectorAll("img")].some(o=>!o.complete&&o.checkVisibility()&&o.loading!=="lazy")||document.fonts?.status==="loading"))return!1;if(n)return!0;
for(const o of e){for(const s of o.querySelectorAll("canvas, svg:not(.lucide), img, table, input, select, button"))if($(s)&&!s.querySelector(W))return!0;if(re(o))return!0}return!1};let _,v,ae,k,P=!1;
const J=()=>{clearInterval(_),clearTimeout(ae),clearTimeout(v),clearTimeout(k),j?.disconnect()},
se=()=>{if(!r?.isConnected||!c||b||r.querySelector('.marimo-cell[aria-busy="true"]')||[...document.querySelectorAll('.running-app-icon, [data-testid="loading-indicator"]')].some(o=>o.checkVisibility())||[...r.querySelectorAll(W)].some(o=>o.checkVisibility()&&o.getBoundingClientRect().height>0))return!1;const t=r.querySelector(".marimo-cell.has-error");
if(t)return E(t.innerText||"A notebook cell failed. Retry or review the source."),l=!0,J(),!1;let n=!1;
for(const o of H("marimo-plotly, marimo-vega, marimo-anywidget",r))if(o.checkVisibility()){if(!ne(o))return oe(o),!1;n=!0}return n?r.getBoundingClientRect().height>=16:ie()},
T=()=>{if(!(l||b||!y||f)){if(!se()){clearTimeout(v),v=void 0;return}
v??=setTimeout(()=>{v=void 0,!(l||b||f||!se())&&(l=!0,J(),X(!0),d.post({type:"lh-marimo-settled"}))},250)}},le=()=>{f||l||b||(!c&&r?(i&&cancelAnimationFrame(i),S()):T())},ce=()=>{
!P||l||b||f||c||k!==void 0||(k=setTimeout(()=>{k=void 0,le()},100))};
y&&(_=setInterval(le,80),ae=setTimeout(()=>{clearInterval(_),P=!0,ce()},45e3));const w=new Set;let q=0,F,z,C;const x=()=>{clearTimeout(F),F=z=void 0};
if(a){const e=()=>{w.size&&(w.clear(),q=performance.now()+350,g())};addEventListener("pointerdown",n=>{w.add(n.pointerId),x()},!0);
const t=n=>{!w.delete(n.pointerId)||w.size||(q=performance.now()+350,g())};
addEventListener("pointerup",t,!0),addEventListener("pointercancel",t,!0),addEventListener("pointermove",n=>{w.size&&n.buttons===0&&e()},!0),addEventListener("blur",e)}let G=!1,de;
const ue=()=>Math.ceil(Math.max(r.scrollHeight,r.getBoundingClientRect().height)),
S=(e=!1)=>{if(i=0,!(!r||f)){if(!c&&ie()){
if(a&&document.fonts&&!P){const t=ue();if(t!==de){de=t,g();return}}
return c=!0,clearTimeout(k),X(!0),d.post({type:"lh-marimo-painted",height:a&&!p.expanded?u:void 0}),a||O.disconnect(),T()}X(e)}},
X=e=>{if(!a||p.expanded||G)return;const t=ue(),n=t-u;if(!c&&t<60||t===u||!e&&(n>0?n<2:-n<8)){t!==z&&x();return}
if(!(u&&w.size)){if(u&&(!e&&t<u||q&&performance.now()<q)){const o=performance.now();
if(t!==z&&(x(),z=t,C=Math.max(o+300,q)),document.querySelector?.('.running-app-icon, .marimo-cell[aria-busy="true"]')&&(C=Math.max(C,o+300)),o<C){
F??=setTimeout(()=>{F=void 0,i&&cancelAnimationFrame(i),S()},C-o);return}}x(),u=t,d.post({type:"lh-marimo-resize",height:t})}},g=()=>{
f||(c?T():ce(),y&&!i&&(!c||a)&&(i=requestAnimationFrame(()=>S())))},O=new ResizeObserver(g);
if(new MutationObserver(e=>{for(const t of e)if(d.onMutation?.(t),f){M=!0;
const n=t.target?.closest?.(".marimo-cell.has-error")||[...t.addedNodes].find(o=>o.matches?.(".marimo-cell.has-error")||o.querySelector?.(".marimo-cell.has-error"));n&&E(n.innerText||"A notebook cell failed.")}
r?.isConnected?c?l||T():g():(r=document.getElementById("App"),r&&y&&(a||!c)&&O.observe(r),g()),te(e)}).observe(document.body,{childList:!0,subtree:!0,characterData:!0,attributeFilter:["src","aria-busy","hidden","class","aria-label","data-testid","role"]}),te(),d.ready=!0,d.onReady?.(),!y)return;
addEventListener("keydown",e=>{if(e.key!=="Escape"||!p.expanded&&e.defaultPrevented)return;
const t='dialog[open], [role="dialog"], [role="listbox"], select, [aria-expanded="true"], input[list], input[aria-haspopup], [contenteditable][aria-haspopup]';
e.composedPath().some(n=>n.matches?.(t))||d.post({type:"lh-marimo-escape"})},!0),addEventListener("keydown",e=>{
if(!p.expanded||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!/^Arrow(Left|Right)$/.test(e.key))return;
const t='input, textarea, select, audio, video, canvas, [contenteditable], [tabindex="0"], [role="slider"], [role="tab"], [role="radio"], [role="listbox"], [role="option"]';
e.composedPath().some(n=>n.matches?.(t))||d.post({type:"lh-marimo-step",step:e.key==="ArrowLeft"?-1:1})}),addEventListener("click",e=>{
const t=e.composedPath().find(n=>n.matches?.("a[href], area[href]"));
t&&/^https?:$/.test(new URL(t.href,location.href).protocol)&&new URL(t.href,location.href).origin!==location.origin&&e.preventDefault()},!0);let I=!1,Q=[];
const fe=()=>{if(!(f||I||!a&&c)){for(const e of Q)clearTimeout(e);
Q=[0,100,280].map(e=>setTimeout(()=>{i&&cancelAnimationFrame(i),S(!0)},e))}};let A=window.innerWidth;
addEventListener("resize",()=>{f||A!==void 0&&A===window.innerWidth||(A=window.innerWidth,d.onResize?.(),fe())}),addEventListener("message",e=>{if(!Z(e)||I)return;const t=e.data;
if(t?.type==="lh-marimo-parked"){f=!0,d.onPark?.(),x(),w.clear();for(const s of Q)clearTimeout(s);
clearTimeout(v),clearTimeout(k),v=k=void 0,i&&cancelAnimationFrame(i),i=0;
for(const s of[document,...[...document.querySelectorAll("*")].flatMap(h=>h.shadowRoot??[])]){for(const h of s.querySelectorAll("audio, video"))h.pause();
for(const h of s.querySelectorAll(".play-slider-btn:has(rect)"))h.click()}return}const n=t?.type==="lh-marimo-resumed";
if(n){if(!f)return;f=!1;const s=M||A!==void 0&&Math.abs(window.innerWidth-A)>=2;
if(A=window.innerWidth,T(),!s){i=requestAnimationFrame(()=>S(!0));return}d.onResume?.(M),M=!1}else if(t?.type!=="lh-marimo-layout"&&t?.type!=="lh-marimo-relayout")return;const o=t.type==="lh-marimo-layout"&&p.expanded&&!t.expanded;
if(t.type==="lh-marimo-layout"&&(Object.assign(p,{expanded:!!t.expanded,availableHeight:Number(t.availableHeight)||0}),p.expanded&&x(),d.onLayout?.(),p.expanded?m.style.setProperty("--lh-board-height",Math.max(320,p.availableHeight-230)+"px"):m.style.removeProperty("--lh-board-height")),!f){
if(d.onRelayout?.(),document.querySelector("marimo-vega")){I=!0;try{window.dispatchEvent(new Event("resize"))}finally{I=!1}}
n?i=requestAnimationFrame(()=>S(!0)):o?(G=!0,requestAnimationFrame(()=>requestAnimationFrame(()=>{G=!1,i&&cancelAnimationFrame(i),S(!0)}))):t.type==="lh-marimo-relayout"&&fe()}}),r&&O.observe(r),g()};
document.readyState==="loading"?addEventListener("DOMContentLoaded",ee,{once:!0}):ee()})();
window.__lhExtStart=1;
(function(){
var B=window.__lhB;if(!B)return;
const{deep,layoutMode,report}=B,{abs,round,min,max,ceil,floor}=Math,rect=e=>e.getBoundingClientRect(),all=(e,s)=>e.querySelectorAll(s),one=(e,s)=>e.querySelector(s);
// Detached ChartPuck images: keep the drawable bitmap until the newest decode wins.
if(window.HTMLImageElement){const e=HTMLImageElement.prototype,s=Object.getOwnPropertyDescriptor(e,"src"),t=new WeakMap;
Object.defineProperty(e,"src",{...s,set(n){
if(t.delete(this),rasters.has(this)||!this.complete||!this.naturalWidth||!/^data:image\/(png|jpeg|webp)|\/virtual-file\//i.test(n)||this.src===n)return s.set.call(this,n);const o=new Image;t.set(this,o);const r=this.src;s.set.call(o,n);
const a=()=>{t.get(this)===o&&this.src===r&&(t.delete(this),s.set.call(this,n))};o.decode().then(a,()=>t.get(this)===o&&t.delete(this))}})}

// DOM src attributes bypass the property setter. Hold the previous decoded content.
const rasters=new WeakMap;function raster(e){let s=rasters.get(e);
if(!e.src||e.srcset||!e.decode){s?.held&&(e.style.content=s.original),rasters.delete(e);return}s||rasters.set(e,s={generation:0});const t=++s.generation,n=e.src;
s.last&&s.last!==n&&!s.held&&(s.original=e.style.content,s.held=!0,e.style.content="url("+JSON.stringify(s.last)+")"),e.decode().then(()=>{
t!==s.generation||n!==e.src||(s.held&&(e.style.content=s.original,s.held=!1),s.last=n)},()=>{})}
const styled=new WeakSet;let widgetSheet;
const ensureSheet=()=>{widgetSheet||(widgetSheet=new CSSStyleSheet,widgetSheet.replaceSync(window.__lhWidgetCss||(document.getElementById("lh-widget-styles")||{}).textContent||""))};
window.__lhWidgetCss&&(ensureSheet(),document.adoptedStyleSheets.push(widgetSheet));
const widgets='marimo-anywidget, marimo-stat, marimo-callout-output, marimo-matrix, marimo-table, marimo-slider, marimo-range-slider, marimo-image-comparison, marimo-vega, marimo-plotly, marimo-tex, marimo-tabs, marimo-form, marimo-code-editor, marimo-button[data-kind*="neutral"], marimo-button:not([data-kind])',
containsDeep=(e,s)=>{for(let t=s;t;t=t.getRootNode?.()?.host)if(e.contains(t))return!0;return!1},
closestDeep=(e,s)=>{for(let t=e;t;t=t.getRootNode?.()?.host){const n=t.closest?.(s);if(n)return n}return null},lensTabs=new Map,
lensKey=e=>{const s=closestDeep(e,".marimo-cell"),
t=[...e.shadowRoot?.querySelectorAll('[role="tab"]')??[]].map(n=>n.textContent?.trim()??"").join("|");return s&&t?s.id+"|"+t:null};
let plots,peersRO;const compact=new WeakMap,widths=new WeakMap,heights=new WeakMap,locking=new WeakSet,bound=new WeakSet,expectedByPlot=new WeakMap,pendingFits=new Map;
let plotFrame=0;const rowsCSS=':is([style*="flex-flow: wrap"], [style*="flex-direction: row"], [style*="flex-direction:row"]):has(> :nth-child(2))',
sizeChanged=(e,{width:s,height:t})=>e.layout.autosize!==!1||abs((e.layout.height||0)-t)>=2||abs((e.layout.width||0)-s)>=2||abs((e._fullLayout.height||0)-t)>=2||abs((e._fullLayout.width||0)-s)>=2,
peerHeight=(e,s)=>{const t=e?.closest?.(rowsCSS);if(!t?.querySelectorAll)return 0;let n=0;
for(const o of all(t,"marimo-anywidget, marimo-image-comparison")){if(o===e||o.contains?.(e))continue;
const r=o.querySelector?.(".lh-smooth-compare, .lh-cmp")||o.shadowRoot?.querySelector?.(".lh-smooth-compare, .lh-cmp, canvas, img")||o,a=round(rect(r).height);a>=220&&a<=s&&a>n&&(n=a)}return n},
hasPeer=e=>{const s=e?.closest?.(rowsCSS);if(!s?.querySelectorAll)return!1;
for(const t of all(s,"marimo-plotly")){if(t===e)continue;
const n=t.shadowRoot?.querySelector?.(".js-plotly-plot")?._fullLayout?.meta;if(n&&!n.lhSquare)return!0}return!1},is3dTrace=e=>/3d$|^(surface|cone|streamtube|volume|isosurface)$/.test(e?.type),
plotInfo=e=>{const s=e.getAttribute?.("data-figure")??"",t=infos.get(e);if(t?.raw===s)return t;
const n={raw:s,managed:s.includes('"lhAutoHeight":true'),square:s.includes('"lhSquare":true'),solid:!1,base:360,title:""};
if(n.managed)try{const o=JSON.parse(s),{margin:r={},xaxis:a,yaxis:c,meta:u,height:i,title:f}=o.layout??{};
if(n.base=Number(u?.lhBaseHeight??i)||360,n.title=typeof f?.text=="string"?f.text:"",n.solid=sceneNames(o.layout).length>0||Array.isArray(o.data)&&o.data.some(is3dTrace),n.square){
const d=p=>Array.isArray(p?.range)?abs(p.range[1]-p.range[0]):0,l=d(a)/d(c);
Object.assign(n,{ratio:l>.4&&l<2.5?l:1,base:Number(u?.lhBaseHeight??i)||400,x:Number(r.l??50)+Number(r.r??16),y:Number(r.t??72)+Number(r.b??46)})}}catch{n.square=!1}return infos.set(e,n),n},infos=new WeakMap,tabRows=new WeakMap,insideTabs=new WeakMap,composed={key:"",sizes:new WeakMap,rows:[]},panePeers=new WeakMap,slots=new WeakMap,
paneSizes=new ResizeObserver(e=>{if(!B.isParked)for(const{target:s}of e){const t=panePeers.get(s);t?.isConnected&&queuePlot(t,rect(t).width)}}),
panePlotSize=(e,s,t,n,o)=>{if(window.innerWidth<=780)return;const r=e.closest?.('[data-lh-pane="right"]');
if(!r||all(r,"marimo-plotly").length!==1||e.closest(rowsCSS))return;let a=r.closest(".marimo-cell")?.previousElementSibling;for(;a&&!a.offsetHeight;)a=a.previousElementSibling;const c=a?.querySelector('[data-lh-pane="left"]');if(!c)return;
for(const x of[c,r])panePeers.get(x)!==e&&(panePeers.set(x,e),paneSizes.observe(x));
const u=c.offsetHeight,i=round(t),f=max(0,r.offsetHeight-e.offsetHeight),d=f>0,l=slots.get(c);
if(l&&abs(l.width-i)<2&&abs(l.rail-u)<8&&l.expanded===layoutMode.expanded&&(l.hasFooter||!d))return l.size;
const g=!one(r,"dl, marimo-stat")&&f<80?max(420,n):240,m=u>=420?u:o||max(u,n+f),y=max(g,m-f);let h;
if(!s.meta?.lhSquare)h={width:i,height:y,fixedHeight:!0};else{
const{x=66,y:A=118,ratio:L=1}=plotInfo(e),z=max(0,min(y-A,(t-x)/L));
h={width:round(z*L+x),height:round(z+A),squareMode:"center",fixedHeight:!0}}
return u>0&&i>0&&slots.set(c,{width:i,rail:u,expanded:layoutMode.expanded,hasFooter:d,size:h}),h};
let fitted={key:""};const heightBudget=e=>{const{expanded:s,availableHeight:t}=layoutMode;if(!s||t<=450)return 0;const n=t+"|"+window.innerWidth;if(fitted.key===n)return fitted.height;
const o=round(max(420,min(680,t*.64))),r=document.getElementById("App")?.getBoundingClientRect?.().height;if(!r||!e?.length)return o;const a=[],c=[...all(document,'[data-lh-pane="left"]')];
for(const{top:i,bottom:f}of[...e,...c].map(d=>rect(d)).sort((d,l)=>d.top-l.top)){const d=a.at(-1);d&&i<d.bottom-8?d.bottom=max(d.bottom,f):a.push({top:i,bottom:f})}const u=r-a.reduce((i,f)=>i+f.bottom-f.top,0);
return fitted={key:n,height:round(max(380,min(900,(t-u-16)/a.length)))},fitted.height},
rowSizes=new ResizeObserver(()=>{!B.isParked&&composed.rows.some(([e,s])=>!e.isConnected||e.clientWidth&&e.clientWidth!==s)&&compose()});
let rowFrame=0;const compose=()=>{if(rowFrame||B.isParked)return;rowFrame=requestAnimationFrame(()=>{rowFrame=0});
const e=deep("marimo-plotly").filter(l=>plotInfo(l).managed&&rect(l).width>0);
if(!e.length){composed.rows.length&&(rowSizes.disconnect(),composed.rows=[],composed.key="",composed.sizes=new WeakMap,document.documentElement.style.removeProperty("--lh-stage"));return}
const s=[...all(document,'[data-lh-pane="left"]')].map(l=>l.offsetWidth),
t=JSON.stringify([window.innerWidth,layoutMode,s,e.map(l=>{const{square:p,ratio:g,base:m,x:y,y:h}=plotInfo(l);return[p,g,m,y,h]})]);
if(t===composed.key&&e.every(l=>composed.sizes.has(l))&&composed.rows.every(([l,p])=>l.clientWidth===p))return;const n=!!composed.key;composed.key=t;const o=document.documentElement.style;o.removeProperty("--lh-stage");const r=one(document,"#App > div"),a=new Map;
for(const l of e){const g=closestDeep(l,rowsCSS)??closestDeep(l,"[data-lh-pane]")??l.parentElement;a.set(g,[...a.get(g)??[],l]),composed.sizes.set(l,null)}
const c=heightBudget([...a.keys()]),u=(l,p)=>{let g=0;
if(!p)for(const m of l){const y=composed.sizes.get(m);
if(!(!y||plotInfo(m).solid))try{const h=JSON.parse(plotInfo(m).raw);g=max(g,fitHeader(h.data,h.layout,y.width)?.extra??0)}catch{}}
for(const m of l){const y=composed.sizes.get(m);if(!y)continue;const h={...y,...p&&{fixedHeight:!0}};g>0&&!plotInfo(m).solid&&(h.rowExtra=g),composed.sizes.set(m,h)}};let i=1/0;
for(const[l,p]of a){const g=l.matches(rowsCSS),
m=g?[...l.children].map(b=>({cell:b,plots:p.filter(N=>containsDeep(b,N))})):[{plots:p}],y=p.filter(b=>plotInfo(b).square),h=floor(l.clientWidth),x=g&&parseFloat(getComputedStyle(l).columnGap)||0,A=l.getRootNode?.()?.host?.localName==="marimo-tabs"?l.getRootNode().host:null,L=g?m.find(b=>b.cell?.querySelector?.("marimo-tabs")):null,z=L?.cell?.querySelector?.("marimo-tabs")??null,k=!!(A||z);
if(l.matches('[data-lh-pane="right"]')&&p.length===1&&!A){i=0;continue}
if(!y.length||!h||m.some(b=>b.plots.length>1)||y.some(b=>peerHeight(b,580)>=220)){
if(g&&h>=660&&p.length>=2&&m.every(b=>b.plots.length<=1)){const b=max(...p.map(w=>plotInfo(w).base||380));
let N=k?c||max(460,min(480,b)):c||max(b,min(440,round(b*1.12))),E=null;
if(z){const w=tabRows.get(z),O=m.filter(I=>I!==L),W=floor((h-2-x*(m.length-1))/m.length),R=L.plots[0]&&plotInfo(L.plots[0]).solid,H=w&&abs(w.rowWidth-h)<4?w.span:R&&m.length===2?min(W,max(380,round(N*.9))):W;w&&abs(w.rowWidth-h)<4&&(N=w.height);
const F=(h-2-x*(m.length-1)-H)/max(1,O.length),$=w&&abs(w.rowWidth-h)<4&&w.rest?w.rest:floor(min(F,N*2.3));H>=280&&$>=300&&(E=m.map(I=>I===L?H:$))}else if(A){const w=insideTabs.get(A);
if(w&&abs(w.rowWidth-h)<4&&w.cols.length===m.length&&w.cols.every((W,R)=>!W.square||m[R].plots[0]&&plotInfo(m[R].plots[0]).solid)&&w.cols.some((W,R)=>!W.square&&W.title&&m[R].plots[0]&&plotInfo(m[R].plots[0]).title===W.title))N=w.height,E=w.cols.map(W=>W.span);else if(m.length===2&&p.filter(W=>plotInfo(W).solid).length===1){
const W=floor((h-2-x)/2),R=min(W,max(380,round(N*.9))),H=floor(min(h-2-x-R,N*2.3));
R>=280&&H>=300&&(E=m.map(F=>F.plots[0]&&plotInfo(F.plots[0]).solid?R:H))}else{const W=floor((h-2-x*(m.length-1))/m.length);W>=280&&(E=m.map(()=>W))}}else{const w=floor((h-2-x*(m.length-1))/m.length);w>=280&&(E=m.map(()=>w))}
E&&(m.forEach(({cell:w,plots:[O]},W)=>{const R=E[W];
O&&(O.style.removeProperty("max-width"),O.style.removeProperty("margin-inline"),composed.sizes.set(O,{width:R,height:N,squareMode:"",...k&&{fixedHeight:!0}})),w&&k&&(w.style.setProperty("flex","0 0 "+R+"px","important"),w.style.setProperty("min-width","0","important"))}),u(p,k),k&&(l.style.justifyContent="center"))}i=0;continue}
const P=m.filter(b=>!y.includes(b.plots[0])),T=c||max(k?460:440,min(480,max(...p.map(b=>plotInfo(b).base||400)))),
j=(b,N)=>{const{ratio:E,x:w,y:O}=plotInfo(b),W=max(150,min(T-O,(N-w)/E));return{width:floor(W*E+w),height:round(W+O),squareMode:"center"}};let S=m.length,v,M,q=0;
for(;S>1;S--)if(v=floor((h-2-x*(S-1))/S),P.length){if(S<m.length)continue;
const b=P.length===1&&one(P[0].cell,"marimo-matrix"),N=b?min(300,h*.26):300,E=b?h-2-x*(S-1)-N:min(h*.6,h-(x+N)*P.length);
if(M=y.map(w=>j(w,E/y.length)),q=(h-2-x*(S-1)-M.reduce((w,O)=>w+O.width,0))/P.length,q>=N&&M.every(w=>w.width>=(b?230:280)))break}else if(v>=280)break;S===1&&(v=h),(S===1||!P.length)&&(M=y.map(b=>j(b,v)));const C=max(...M.map(b=>b.height));
S>1&&P.length&&(q=floor(min(q,C*2.3))),y.forEach((b,N)=>{
composed.sizes.set(b,{...M[N],...k&&{fixedHeight:!0}}),b.style.maxWidth=M[N].width+"px",b.style.marginInline="auto"});let _=0;
for(const{cell:b,plots:[N]}of m){const E=composed.sizes.get(N),w=E?.width??(S>1?q:h);
!E&&N&&S>1&&composed.sizes.set(N,{width:q,height:C,squareMode:"",...k&&{fixedHeight:!0}}),_=S>1?_+w:max(_,w),b&&(b.style.setProperty("flex",S>1||!P.length?"0 0 "+w+"px":"1 1 100%","important"),b.style.setProperty("min-width","0","important"))}
if(S>1&&z&&L?.plots[0]){const b=composed.sizes.get(L.plots[0]);b&&tabRows.set(z,{span:b.width,rest:q,height:C,rowWidth:h})}
S>1&&A&&insideTabs.set(A,{rowWidth:h,height:C,cols:m.map(({plots:[b]})=>({span:composed.sizes.get(b)?.width??q,square:!!(b&&plotInfo(b).square),title:b?plotInfo(b).title:""}))}),S>1&&u(p,k),S>1&&(_=min(h,_/m.length*S+x*(S-1)+2)),g&&(l.style.justifyContent="center"),i=min(i,h-_)}const f=r?.clientWidth??0,d=max(640,f-floor(i));
!s.length&&!one(document,"marimo-tabs")&&Number.isFinite(i)&&d<f-8&&o.setProperty("--lh-stage",d+"px"),composed.rows=[...a.keys()].map(l=>[l,l.clientWidth]),rowSizes.disconnect();for(const[l]of composed.rows)rowSizes.observe(l);if(n)for(const l of e)boundHost(l)&&queuePlot(l,rect(l).width)},boundHost=e=>!!e.shadowRoot?.querySelector(".js-plotly-plot")?._fullLayout,
managedSize=(e,s,t)=>{compose();const n=composed.sizes.get(e);if(n)return n;
const o=heightBudget(),r=Number(s?.meta?.lhBaseHeight)||Number(s?.height)||360,a=panePlotSize(e,s,t,r,o);if(a)return a;const c=peerHeight(e,o?max(o,580):480);
if(c>=220){const d=s?.meta?.lhSquare?min(t,c+76):t;
return{width:round(d),height:c,squareMode:s?.meta?.lhSquare?"center":""}}
if(s?.meta?.lhSquare){const d=hasPeer(e),l=s?.margin||{},p=Number(l.l??50),g=Number(l.r??16),m=Number(l.t??72),y=Number(l.b??46),h=o?min(o,640):d?min(440,round(r*1.18)):min(460,max(r,440)),x=t<400?max(240,min(r,round(t*.92))):d?min(h,r):max(r,min(h,round(t*.86))),A=max(160,x-m-y),L=min(t,max(round(A+p+g+24),min(t,410)));return{width:round(L),height:x,squareMode:"center"}}
const u=min(440,round(r*1.18)),i=t<440?max(240,min(r,round(t*.85))):max(r,min(u,round(t*(t<760?.52:.42)))),f=o?max(i,min(o,round(max(400,t*.65)))):i;return{width:round(t),height:f,squareMode:""}},
setSquare=(e,{squareMode:s})=>{e.classList.toggle("lh-square",!!s),e.classList.toggle("lh-square-center",s==="center")},isSinglePlot=e=>!layoutMode.expanded&&!closestDeep(e,rowsCSS),
noDefaultLegend=/^(contour|heatmap|surface|mesh3d|volume|isosurface|choropleth|density|histogram2d|parcoords|sankey|treemap|sunburst|icicle|table|indicator)/,
fitHeader=(e,s,t)=>{const n=s?.title?.text??"";
if(typeof n!="string"||t>=560||/[$]|<[/a-z]/i.test(n))return null;
const o=Number(s?.font?.size)||12,r=Number(s?.title?.font?.size)||o*1.4,a=max(12,floor((t-(sceneNames(s).length?108:12))/(r*.49))),c=[""];
for(const g of n.split(/\s+/)){const m=c.at(-1);m&&m.length+g.length+1>a?c.push(g):c[c.length-1]=m?m+" "+g:g}
const u=(e??[]).filter(g=>g.showlegend===!0||g.showlegend!==!1&&!noDefaultLegend.test(g.type??"")),i=s.legend??{};let f=0;
if(s.showlegend!==!1&&(u.length>1||u.some(g=>g.showlegend))&&i.orientation==="h"&&(i.y??0)>=1){
const g=u.map(h=>String(h.name??"trace 0").length*o*.56+46),m=max(120,t-Number(s.margin?.l??56)-Number(s.margin?.r??18)),y=max(1,floor(m/max(...g)));f=ceil(u.length/y)}const d=Number(s.margin?.t??72);
if(!n){const g=(s.annotations??[]).some(y=>y.yref==="paper"&&y.y>=1)?24:0,m=f?max(0,ceil(14+f*o*1.55+g-d)):0;return m?{text:"",top:d+m,extra:m,pad:0}:null}
const l=c.length>1?round(r*.7):0,p=max(0,ceil(14+l+c.length*r*1.3+(f?f*o*1.55+8:0)-d));
return c.length===1&&!p?null:{text:c.join("<br>"),top:d+p,extra:p,pad:l}},authored=new WeakMap,drawn=new WeakMap,retried=new WeakSet,
figureKey=(e,s,t)=>{const n=Object.fromEntries(Object.entries(t??{}).filter(([r])=>/^[xy]axis\d*$/.test(r)).map(([r,a])=>[r,{...a,type:a?.type??e?._fullLayout?.[r]?.type??null}])),
o=r=>r&&typeof r=="object"&&!Array.isArray(r)&&!ArrayBuffer.isView(r)?Object.fromEntries(Object.keys(r).sort().map(a=>[a,r[a]])):r;
return JSON.stringify([s,{...t,...n}],(r,a)=>r[0]==="_"?void 0:o(a))},marks=new WeakMap,
moveMarks=(e,s,t,n)=>{if(!e||typeof e!="object"||!s)return t;
const o=JSON.stringify([s.shapes,s.annotations],(c,u)=>c[0]==="_"?void 0:u),r=marks.get(e);if(marks.set(e,o),r===void 0||r===o)return t;
const a=s.annotations?.length?{shapes:e.layout?.shapes??s.shapes??[],annotations:e.layout?.annotations??s.annotations}:{shapes:e.layout?.shapes??s.shapes??[]};
return Promise.resolve(t).then(async c=>{if(marks.get(e)!==o||!e.isConnected)return c;const u=locking.has(e);locking.add(e),n.relayout=!0,n.watch();
try{await window.Plotly.relayout(e,a)}finally{u||locking.delete(e)}return c})},
keepNotesInside=e=>{const s=e?.querySelector?.(".main-svg")?.getBoundingClientRect();
for(const t of s?.width?all(e,".annotation"):[]){if(one(t,".annotation-arrow-g"))continue;t.style.transform="";
const n=rect(t),o=n.width>=s.width?0:max(0,s.left+2-n.left)-max(0,n.right-s.right+2);o&&(t.style.transform="translateX("+o+"px)")}},motion=typeof matchMedia=="function"&&matchMedia("(prefers-reduced-motion: reduce)"),reduced=()=>!!motion?.matches,
parseNum=e=>{if(typeof e!="string"||e.length>48)return null;
const s=/^([^0-9+\-\u2212]*)([+\-\u2212]?)(\d+(?:\.\d+)?)([^0-9]*)$/.exec(e);if(!s)return null;
const t=s[2],n=s[3].includes(".")?s[3].split(".")[1].length:0,o=(t==="-"||t==="−"?-1:1)*Number(s[3]);
return Number.isFinite(o)?{pre:s[1],plus:t==="+",minus:t==="−"?"−":"-",dec:n,suf:s[4],num:o}:null},
formatNum=(e,s)=>{const t=.5*Math.pow(10,-s.dec),n=abs(e)<t?0:e,o=n<0?s.minus:s.plus&&n>0?"+":"";return s.pre+o+abs(n).toFixed(s.dec)+s.suf},metrics='dl[style*="auto-fit"], [data-lh-metric]',metricState=new Map,liveMetrics=new Set,written=new WeakMap,writeMetric=(e,s)=>{written.set(e,s),e.data!==s&&(e.data=s)},endMetric=e=>{liveMetrics.delete(e),e.dd.classList?.remove("lh-metric-live")},
pruneMetrics=()=>{for(const[e,s]of metricState)s.node?.isConnected||(endMetric(s),metricState.delete(e),s.node=s.dd=null)},
syncMetrics=e=>{if(B.isParked||!e?.querySelectorAll||reduced())return;const s=e.matches?.(metrics)?[e]:all(e,metrics);if(!s.length)return;pruneMetrics();const t=performance.now();
for(const n of s){const o=n.closest?.(".marimo-cell"),r=Array.prototype.indexOf.call((o||document).querySelectorAll(metrics),n),a=(o?.id??"")+"|"+r+"|";
for(const[c,u]of all(n,"dd").entries()){const i=u.firstChild;
if(i&&!i.isConnected||i&&written.get(i)===i.data&&i.nodeType===3)continue;
const f=i?.nodeType===3&&parseNum(i.data),d=a+c+"|"+(u.previousElementSibling?.textContent?.trim()??""),l=metricState.get(d);
if(!f||!l||l.pre!==f.pre||l.suf!==f.suf){
l&&endMetric(l),f?metricState.set(d,{...f,cur:f.num,target:f.num,node:i,dd:u,lastAt:0}):metricState.delete(d);continue}const p=f.num!==l.target;
l.node=i,l.dd=u,l.rawText=i.data,l.dec=f.dec,l.plus=f.plus,l.minus=f.minus,p?(l.streaming=l.lastAt>0&&t-l.lastAt<180,l.lastAt=t,l.target=f.num,l.cur+=(f.num-l.cur)*(l.streaming?.82:.35),l.at=t,writeMetric(i,formatNum(l.cur,l)),u.classList?.add("lh-metric-live"),liveMetrics.add(l)):liveMetrics.has(l)&&writeMetric(i,formatNum(l.cur,l))}}kickAnim()},activeSvg=new Map,svgByKey=new Map,svgGen=new WeakMap,svgAt=new WeakMap,svgSlow=new WeakSet,strikes=new WeakSet,guarded=new WeakSet,
selectors=[".barlayer .trace .point path",".barlayer .trace text.bartext",".scatterlayer .trace .lines path.js-line",".scatterlayer .trace .points path.point",".shapelayer path",".scatterlayer .trace path.js-fill"],coord=/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g,
svgSnap=(e,s)=>{const t=e._fullLayout,n=[],
o=JSON.stringify([t.barmode,round(t.width||0),round(t.height||0),...(e._fullData||[]).map(a=>[a.type,a.xaxis||"x",a.yaxis||"y"]),...Object.keys(t).filter(a=>/^[xy]axis\d*$/.test(a)).sort().map(a=>{const c=t[a];return[a,c.type,c.domain,c.range,c._offset,c._length]})]);let r=0;
for(let a=0;a<selectors.length;a++){const c=all(e,selectors[a]);if(a===3&&c.length>300)continue;const u=a===1||a===3?"transform":"d";let i=0;
for(const f of c){const d=i++,l=f.getAttribute(u);if(!l||l.length>24e3||u==="d"&&/[Aa]/.test(l))continue;const p=l.match(coord);if(!p||p.length>800)continue;if((r+=p.length)>2400)return null;const g=Float64Array.from(p,Number);if(!g.every(Number.isFinite))continue;const y=(a===1&&f.firstChild?.nodeType===3&&f.firstChild)?.data;
n.push({kind:a,index:d,attr:u,raw:l,tpl:l.split(coord),nums:g,rawText:y,text:parseNum(y)}),s?.push(f)}}return{sig:o,parts:n}},
restore=e=>{e.el.setAttribute(e.attr,e.raw),e.part.current=null,e.node&&(e.node.data=e.rawText)},
finishSvg=e=>{const s=activeSvg.get(e);if(s){for(const t of s.tracks)restore(t);activeSvg.delete(e)}},
paintSvg=(e,s)=>{for(const t of e.tracks){const{nums:n,tpl:o,current:r}=t.part,a=r.nums;let c=o[0],u=0;
for(let i=0;i<n.length;i++)a[i]+=(n[i]-a[i])*s,u=max(u,abs(n[i]-a[i])),c+=a[i]+o[i+1];
t.node&&(r.value+=(t.text.num-r.value)*s),u<(e.streaming?.75:.25)&&(!t.node||abs(t.text.num-r.value)<t.tol)?(restore(t),e.tracks.delete(t)):(t.el.setAttribute(t.attr,t.displayed=c),t.node&&(t.node.data=t.displayText=formatNum(r.value,t.text)))}},stats={frames:0,totalMs:0,maxMs:0};
Object.defineProperty(window,"__lhSmoothStats",{get:()=>({...stats,activePlots:activeSvg.size,liveMetrics:liveMetrics.size})});
let animFrame=0,epoch=0;const kickAnim=()=>{
!animFrame&&(activeSvg.size||liveMetrics.size)&&(animFrame=requestAnimationFrame(stepAnim))},
stepAnim=e=>{const s=performance.now();animFrame=0;
for(const[n,o]of activeSvg){const r=performance.now(),a=max(1,e-o.at);
o.at=e,paintSvg(o,1-Math.exp(-a/(o.streaming?6.5:18))),o.tracks.size?performance.now()-r>4&&(strikes.has(n)?(svgSlow.add(n),finishSvg(n)):strikes.add(n)):activeSvg.delete(n)}
for(const n of liveMetrics){const o=max(1,e-n.at);n.at=e;const r=n.cur;
n.cur+=(n.target-n.cur)*(1-Math.exp(-o/(n.streaming?6.5:20))),abs(n.target-n.cur)<.45*10**-n.dec||n.cur===r?(n.cur=n.target,writeMetric(n.node,n.rawText),endMetric(n)):writeMetric(n.node,formatNum(n.cur,n))}kickAnim();const t=performance.now()-s;stats.frames++,stats.totalMs+=t,stats.maxMs=max(stats.maxMs,t)},
stopSmooth=()=>{pruneMetrics(),epoch++,animFrame&&cancelAnimationFrame(animFrame),animFrame=0;for(const e of activeSvg.keys())finishSvg(e);
for(const e of liveMetrics)e.cur=e.target,writeMetric(e.node,e.rawText),endMetric(e)};
motion?.addEventListener?.("change",stopSmooth);
const morph=(e,s,t,n,o,r)=>{if(!s||s.sig!==t.sig||s.parts.length!==t.parts.length)return;const a=new Set;
if(t.parts.forEach((i,f)=>{const d=s.parts[f];
if(d===i||d.kind!==i.kind||d.index!==i.index||d.tpl.length!==i.tpl.length||!d.tpl.every((m,y)=>m===i.tpl[y]))return;
const l=d.current?.nums??d.nums,p=d.current?.value??d.text?.num,g=d.text&&i.text&&d.text.pre===i.text.pre&&d.text.suf===i.text.suf&&p!==i.text.num;
!g&&!l.some((m,y)=>abs(m-i.nums[y])>.25)||(i.current={nums:d.current?l.slice():l,value:p},a.add({part:i,i:f,el:n[f],attr:i.attr,raw:i.raw,node:g&&n[f].firstChild,text:i.text,rawText:i.rawText,tol:g&&max(.45*10**-i.text.dec,Number.EPSILON*abs(i.text.num))}))}),!a.size)return;
if(!guarded.has(e)){guarded.add(e);const i=()=>finishSvg(e);
for(const f of["pointerenter","pointermove"])e.addEventListener(f,i,{passive:!0,capture:!0})}const c={tracks:a,at:r,streaming:o};if(paintSvg(c,o?.82:.38),!a.size)return;const u=activeSvg.get(e);if(u)for(const i of a)u.tracks.add(i);else activeSvg.set(e,c);kickAnim()},pendingMorph=new WeakMap,
drawOnce=(e,s,t,n,o,r)=>{let a;try{r?.displayModeBar===!1&&(a=figureKey(t,n,o))}catch{}
const c=drawn.get(t),u=!t?._fullLayout,i=t?.querySelector&&!one(t,".main-svg");
if(a&&!u&&!i&&c?.key===a&&performance.now()-c.at<250)return c.result;
const f=t?.getRootNode?.()?.host,d=f&&viewKey(f),l=(svgGen.get(t)||0)+1,p=epoch;t&&typeof t=="object"&&svgGen.set(t,l);
const g=()=>!B.isParked&&!reduced()&&t?.isConnected&&!svgSlow.has(t)&&t._fullLayout&&!sceneNames(t._fullLayout).length&&t.querySelector?.(".main-svg"),m=g()?svgSnap(t):(u||i)&&d?svgByKey.get(d):null;finishSvg(t);let y;
const h={watch:()=>{!m||t.nodeType!==1||pendingMorph.get(t)!==h||(y??=new MutationObserver(k=>{
const P=h.relayout?".shapelayer":".barlayer,.scatterlayer,.shapelayer";k.some(T=>T.target.closest(P))&&h.commit()}),y.observe(t,{subtree:!0,childList:!0,attributeFilter:["d","transform"]}))},commit:()=>{if(y?.disconnect(),svgGen.get(t)!==l||p!==epoch||!g())return;
const k=[],P=svgSnap(t,k),T=h.target||m,j=performance.now(),S=activeSvg.get(t);
if(S){for(const v of S.tracks){const M=P?.parts[v.i],q=v.part,C=k[v.i];
if(M&&M.kind===q.kind&&M.index===q.index){
if(C===v.el&&M.raw===v.displayed&&(M.raw=q.raw,M.nums=q.nums,M.tpl=q.tpl),v.node&&C.firstChild===v.node&&M.rawText===v.displayText&&(M.rawText=q.rawText,M.text=q.text),P.sig===T.sig&&P.parts.length===T.parts.length&&M.raw===q.raw&&M.rawText===q.rawText){
P.parts[v.i]=q,v.el=C,C.getAttribute(v.attr)!==v.displayed&&C.setAttribute(v.attr,v.displayed),v.node&&(v.node=C.firstChild,v.node.data!==v.displayText&&(v.node.data=v.displayText));continue}
C.setAttribute(M.attr,M.raw),M.text&&(C.firstChild.data=M.rawText)}S.tracks.delete(v)}S.tracks.size||activeSvg.delete(t)}if(!P){d&&svgByKey.delete(d);return}
if(h.target)P.at=T.at;else{const v=svgAt.get(t)||m?.at;h.streaming=v>0&&j-v<180,m&&svgAt.set(t,P.at=j)}
h.target=P,d&&(svgByKey.delete(d),svgByKey.size>=32&&svgByKey.delete(svgByKey.keys().next().value),svgByKey.set(d,P)),morph(t,T,P,k,h.streaming,j)}};
t&&typeof t=="object"&&(pendingMorph.set(t,h),!bound.has(t)&&t.on&&t.removeListener&&t.on("plotly_afterplot",h.commit),h.watch());
const x=()=>{y?.disconnect(),t?.removeListener?.("plotly_afterplot",h.commit),pendingMorph.get(t)===h&&pendingMorph.delete(t)},A=()=>{x(),h.commit()};let L;try{L=e.call(s,t,n,o,r)}catch(k){throw x(),k}const z=moveMarks(t,o,L,h);
if(z?.then?z.then(A,x):A(),o?.annotations?.length&&Promise.resolve(z).then(()=>keepNotesInside(t)).catch(()=>{}),a&&u&&(a=figureKey(t,n,o)),t&&typeof t=="object"){clearTimeout(c?.expiry);const k={key:a,at:performance.now(),result:Promise.resolve(z)};
a&&(k.expiry=setTimeout(()=>{k.key=void 0},300)),drawn.set(t,k),Promise.resolve(z).catch(P=>{
if(drawn.get(t)===k&&drawn.delete(t),retried.has(t))return report(P?.message??P);
retried.add(t),setTimeout(()=>{t.isConnected&&window.Plotly.react(t,n,o,r)},150)})}return z},sceneNames=e=>Object.keys(e??{}).filter(s=>/^scene\d*$/.test(s)),
liveScene=(e,s,t)=>{const n=(Array.isArray(e)?e:[]).filter(is3dTrace).map(c=>c.scene||"scene"),o=[...new Set([...sceneNames(s),...n])];if(!o.length)return[s,t];
const r=s?.dragmode===!1?{...s,dragmode:void 0}:s,
a=Object.fromEntries(o.map(c=>[c,{...r?.[c],dragmode:r?.[c]?.dragmode||"turntable"}]));return[{uirevision:"lh",...r,...a},{...t,scrollZoom:"gl3d"}]},
stepBack=e=>({...e,...Object.fromEntries(sceneNames(e).filter(s=>e[s].camera?.eye).map(s=>{const{eye:t}=e[s].camera;
return[s,{...e[s],camera:{...e[s].camera,eye:{x:t.x*1.18,y:t.y*1.18,z:t.z*1.18}}}]}))}),views=new Map,
viewKey=e=>{const s=closestDeep(e,".marimo-cell");return s&&s.id+"/"+deep("marimo-plotly",s).indexOf(e)},
saveView=(e,s)=>{const t=Object.entries(s??{}).filter(([n,o])=>/^scene\d*\.(camera|aspect)/.test(n)&&o);
t.length&&views.set(viewKey(e),{...views.get(viewKey(e)),...Object.fromEntries(t)})},
withView=(e,s)=>{const t=views.size&&views.get(viewKey(e));if(!t)return s;const n={...s};
for(const[o,r]of Object.entries(t)){const[a,c]=o.split(".");n[a]&&(n[a]={...n[a],[c]:r})}return n},
icons={reset:["Reset view","M3 12a9 9 0 1 0 3-6.7M3 4v5h5"],in:["Zoom in","M12 5v14M5 12h14"],out:["Zoom out","M5 12h14"]},
addViews=(e,s,t)=>{if(!e||[...e.children].some(r=>r.classList.contains("lh-view")))return;const n=document.createElement("div");n.className="lh-view";
const o=r=>s()?.dispatchEvent(new WheelEvent("wheel",{deltaY:r,bubbles:!0,cancelable:!0,composed:!0}));
for(const[r,a]of[["out",()=>o(120)],["in",()=>o(-120)],["reset",t]]){const c=document.createElement("button");
c.type="button",c.title=icons[r][0],c.setAttribute("aria-label",icons[r][0]),c.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[r][1]+'"/></svg>',c.addEventListener("click",a),n.append(c)}e.append(n)},
resetScene=e=>{const s=authored.get(e)?.layout??{},t={};
for(const n of sceneNames(e._fullLayout)){
const{camera:o=null,aspectmode:r=null,aspectratio:a=null}=s[n]??{};
Object.assign(t,{[n+".camera"]:o,[n+".aspectmode"]:r,[n+".aspectratio"]:a})}return window.Plotly.relayout(e,t)};
let zooming;const sceneAt=e=>e.composedPath().find(s=>s.matches?.(".gl-container, .three-widget-container"));
addEventListener("pointerdown",e=>{zooming=sceneAt(e)},!0),addEventListener("pointermove",e=>{zooming&&!e.buttons&&sceneAt(e)!==zooming&&(zooming=void 0)},!0),addEventListener("wheel",e=>{
e.isTrusted&&!layoutMode.expanded&&sceneAt(e)&&sceneAt(e)!==zooming&&e.stopImmediatePropagation()},{capture:!0,passive:!0}),addEventListener("lh-scene",e=>{const s=e.composedPath()[0],t=one(s,".three-widget-container");
addViews(t,()=>one(t,"canvas"),()=>s.dispatchEvent(new CustomEvent("lh-view-reset")))});
let lastDraw=0,stopPlaying;const playIcon=e=>'<svg viewBox="0 0 12 12" aria-hidden="true"><path d="'+(e?"M2 1h3v10H2zM7 1h3v10H7z":"M2.5 1v10l8-5z")+'"/></svg>',
addPlayButton=e=>{const s=e.shadowRoot,{start:t,stop:n,step:o,steps:r,disabled:a,orientation:c=""}=e.dataset,u=JSON.parse(r||"[]")??[],i=u.length?u.length-1:round((n-t)/(Number(o)||(n-t)/100));
if(!(i>=3)||a==="true"||c.includes("vertical")||e.getRootNode()!==document||one(s,".lh-play"))return;const f=document.createElement("button");f.type="button",f.className="lh-play";
const d=y=>{f.innerHTML=playIcon(y),f.title=y?"Pause":"Play through every value",f.setAttribute("aria-label",f.title),f.setAttribute("aria-pressed",String(y))},
l=y=>one(s,'[role="slider"]')?.dispatchEvent(new KeyboardEvent("keydown",{key:y,bubbles:!0,composed:!0,cancelable:!0})),p=max(1,round(i/60)),g=max(90,min(700,6e3*p/i));
f.addEventListener("click",()=>{if(stopPlaying?.host===e)return stopPlaying();stopPlaying?.();let y;
stopPlaying=()=>{clearTimeout(y),stopPlaying=void 0,d(!1)},stopPlaying.host=e,d(!0);
const h=()=>one(s,'[role="slider"]'),x=()=>!e.isConnected||!h()||h().getAttribute("aria-valuenow")===h().getAttribute("aria-valuemax");x()&&l("Home");
const A=()=>{if(x())return stopPlaying?.();const L=performance.now();for(let k=0;k<p;k++)l("ArrowRight");
const z=()=>{const k=one(document,"marimo-plotly")&&lastDraw<L&&performance.now()-L<900;y=setTimeout(k?z:A,k?60:0)};y=setTimeout(z,g)};y=setTimeout(A,250)}),d(!1);
const m=()=>{const y=one(s,'[role="slider"]')?.closest(".flex.items-center.gap-2");y&&y.lastElementChild!==f&&y.append(f)};m(),new MutationObserver(m).observe(s,{childList:!0,subtree:!0})};
for(const e of["pointerdown","keydown"])addEventListener(e,s=>{
s.isTrusted&&stopPlaying&&!s.composedPath().some(t=>t.classList?.contains("lh-play"))&&stopPlaying()},!0);
const clearManaged=e=>{e.classList.contains("lh-managed")&&(e.classList.remove("lh-managed","lh-single-plot"),e.style.removeProperty("--lh-plot-height"))},
planManaged=(e,s,t,n,o)=>{const r=managedSize(e,t,n),a=o?fitHeader(o.data,o.layout,r.width):null,c=max(a?.extra??0,r.rowExtra??0),u={width:r.width,height:r.fixedHeight?r.height:r.height+c},i=o?.layout??t,f=Number(i.margin?.t??t.margin?.t??72),d=c>0?sceneNames(i).length?f+round(c*.45):a?a.top+(c-a.extra):f+c:a?a.top:i.margin?.t;
return e.classList.add("lh-managed"),e.style.setProperty("--lh-plot-height",u.height+"px"),setSquare(e,r),expectedByPlot.set(s,u),{sized:r,fit:a,extra:c,expected:u,top:d}},
queuePlots=(e=document)=>{for(const s of deep("marimo-plotly",e)){const t=rect(s).width;t>0&&queuePlot(s,t)}},byPlot=new WeakMap,cleanAxes=new WeakMap,floors=new Map,
applyAxisFloor=(e,s,t)=>{if(!t||typeof t!="object"||sceneNames(t).length)return t;const n=e&&viewKey(e),o=byPlot.get(s)??(n?floors.get(n):null);if(!o)return t;
const r=Number(t.margin?.b??0),a=!!(typeof t.xaxis?.title=="string"?t.xaxis.title:t.xaxis?.title?.text),c=Number(typeof t.xaxis?.title=="object"?t.xaxis.title?.standoff??0:0),u=o.b>r,i=a&&o.s>c;if(!u&&!i)return t;const f={...t};
if(u&&(f.margin={...t.margin,b:o.b}),i){
const d=typeof t.xaxis.title=="object"?t.xaxis.title:{text:t.xaxis.title};f.xaxis={...t.xaxis,title:{...d,standoff:o.s}}}return f},
wrapPlotlyReact=()=>{const e=window.Plotly;if(!e||typeof e.react!="function"||e.react.__lhWrapped)return;
const s=e.react,t=function(n,o,r,a){lastDraw=performance.now();
try{const c=n?.getRootNode?.()?.host;if([r,a]=liveScene(o,r,a),!B.isParked&&c?.localName==="marimo-plotly"&&r&&typeof r=="object"){
if(r=applyAxisFloor(c,n,r),r.meta?.lhAutoHeight===!1)clearManaged(c);else if(r.meta?.lhAutoHeight){const u=isSinglePlot(c);
c.classList.contains("lh-single-plot")!==u&&c.classList.toggle("lh-single-plot",u);const i=round(rect(c).width);
if(i>0){i<380&&(r=stepBack(r)),authored.set(n,{data:o,layout:r});
const{fit:f,extra:d,expected:l,top:p}=planManaged(c,n,r,i,{data:o,layout:r});locking.add(n);
const g=drawOnce(s,this,n,o,{...withView(c,r),autosize:!1,...l,...f&&{title:{...r.title,text:f.text,pad:{...r.title.pad,t:f.pad}}},...(f||d>0)&&{margin:{...r.margin,t:p}}},a);
return Promise.resolve(g).finally(()=>{if(locking.delete(n),B.isParked)return;fixAxisOverlap(n);const m=round(rect(c).width);c.isConnected&&m>0&&abs(m-i)>=2&&queuePlot(c,m)}),g}}}}catch{}
return drawOnce(s,this,n,o,withView(n?.getRootNode?.()?.host,r),a)};t.__lhWrapped=!0,e.react=t},
fixAxisOverlap=e=>{const s=e?._fullLayout;
if(!s||locking.has(e)||sceneNames(s).length||!window.Plotly?.relayout)return;
const t=e.querySelector?.(".g-xtitle text, .xtitle"),n=e.querySelectorAll?.(".xtick text");if(!t||!n?.length)return;
const o=s.xaxis,r=JSON.stringify([s.width,s.height,s.margin,o?.range,o?.domain,o?.tickfont,o?.tickangle,o?.ticklabelstandoff,o?.title?.standoff,o?.title?.font,t.textContent,t.childElementCount,Array.from(n,x=>[x.textContent,x.childElementCount,x.style?.fontSize])]);if(cleanAxes.get(e)===r)return;cleanAxes.delete(e);const a=t.getBoundingClientRect?.();if(!a||!a.height)return;let c=0;
for(const x of n){const A=x.getBoundingClientRect?.();A&&A.bottom>c&&(c=A.bottom)}if(!c)return;
const u=a.top-c,i=Number(s.margin?.b??48),f=Number(s.xaxis?.title?.standoff??12);if(u>=6||i>=130){cleanAxes.set(e,r);return}
const d=min(44,ceil(8-u)),l=min(130,max(i,ceil(i+d))),p=min(48,ceil(f+d));if(l<=i&&p<=f)return;const g=byPlot.get(e),m={b:max(g?.b??0,l),s:max(g?.s??0,p)};byPlot.set(e,m);const y=e.getRootNode?.()?.host,h=y&&viewKey(y);
h&&floors.set(h,m),locking.add(e),Promise.resolve(window.Plotly.relayout(e,{"margin.b":l,"xaxis.title.standoff":p})).catch(()=>{}).finally(()=>locking.delete(e))},
checkPlot=(e,s)=>{if(B.isParked||(wrapPlotlyReact(),!s?._fullLayout||locking.has(s)||pendingFits.has(e)))return;const t=expectedByPlot.get(s);
(t?sizeChanged(s,t):s._fullLayout.meta?.lhAutoHeight)?queuePlot(e,rect(e).width):fixAxisOverlap(s)},
bindPlot=e=>{wrapPlotlyReact();const s=e.shadowRoot?.querySelector(".js-plotly-plot");
if(s?._fullLayout&&!bound.has(s)){const t=()=>{pendingMorph.get(s)?.commit(),checkPlot(e,s)};
s.on?.("plotly_afterplot",t),s.addEventListener?.("plotly_afterplot",t),bound.add(s),sceneNames(s._fullLayout).length&&addViews(e.shadowRoot,()=>one(s,".gl-container canvas"),()=>{views.delete(viewKey(e)),resetScene(s)}),s.on?.("plotly_relayout",n=>saveView(e,n))}return s},
fitPlots=()=>{if(plotFrame=0,!B.isParked){wrapPlotlyReact();
for(const[e,s]of pendingFits){if(!e.isConnected)continue;const t=bindPlot(e),n=t?._fullLayout;if(!n)continue;const o=n.meta?.lhAutoHeight===!1;o&&clearManaged(e);
const r=!o&&(!!n.meta?.lhAutoHeight||e.classList.contains("lh-managed"));if(!r&&!n.autosize)continue;const a=r&&isSinglePlot(e);let c=s;
if(e.classList.contains("lh-single-plot")!==a&&(e.classList.toggle("lh-single-plot",a),c=rect(e).width),!c)continue;const u=compact.get(t);let i;
if(c<=480&&!u&&n.xaxis2?.domain[0]>=n.xaxis?.domain[1]){const{legend:f,yaxis2:d}=t.layout,l={};
n.showlegend&&!f?.orientation&&f?.x==null&&f?.y==null&&(l.legend=f??null,i={legend:{...f,orientation:"h",y:-.4}}),d?.title?.text&&!d.side&&n.xaxis2.domain[1]===1&&(l["yaxis2.side"]=null,(i??={})["yaxis2.side"]="right"),i&&compact.set(t,l)}else c>480&&u&&(compact.delete(t),i=u);
if(r){const f=authored.get(t),{fit:d,expected:l,top:p}=planManaged(e,t,n,c,f),g=d?d.text:f?.layout.title?.text;
g&&t.layout.title?.text!==g?i={...i,"title.text":g,"title.pad.t":d?.pad??0,"margin.t":p??null}:p!=null&&t.layout.margin?.t!==p&&(i={...i,"margin.t":p}),(i||sizeChanged(t,l))&&(i={...i,autosize:!1,...l})}else(i||abs(n.width-c)>=2)&&(i={autosize:!0,...i});
i&&window.Plotly?.relayout?(locking.add(t),Promise.resolve(window.Plotly.relayout(t,i)).catch(report).finally(()=>{locking.delete(t),!B.isParked&&t.isConnected&&fixAxisOverlap(t)})):fixAxisOverlap(t)}pendingFits.clear()}},
queuePlot=(e,s)=>{B.isParked||(pendingFits.size||(plotFrame=requestAnimationFrame(fitPlots)),pendingFits.set(e,s))},formulas=new Set,fitters=new WeakMap,
refitMath=()=>{for(const e of formulas)e.isConnected?B.isParked||fitters.get(e)():formulas.delete(e)};
document.fonts?.addEventListener("loadingdone",refitMath);
const watchMath=e=>{const s=e.shadowRoot,t=e.localName==="marimo-tex";if(fitters.has(e)){formulas.add(e);return}if(!t&&!one(s,".latex-tangle, .formula-animation"))return;let n,o;
const r=()=>{if(B.isParked||!n?.clientWidth)return;
const u=one(n,t?".katex-html":".latex-tangle__formula .katex-html, .formula-animation .katex-html");
if(u)if(n.style.removeProperty("--lh-tex-scale"),t){n.removeAttribute("data-lh-wrap");const i=n.clientWidth/u.scrollWidth;if(i>=1)return;
n.style.setProperty("--lh-tex-scale",String(max(.55,i*.98))),i*.98<.55&&(n.setAttribute("data-lh-wrap",""),u.scrollWidth>n.clientWidth&&n.style.setProperty("--lh-tex-scale",String(i*.98)))}else{
const i=getComputedStyle(n),f=n.clientWidth-parseFloat(i.paddingLeft)-parseFloat(i.paddingRight),d=[...all(u,".base")].map(p=>rect(p)),l=d.length?max(...d.map(p=>p.right))-min(...d.map(p=>p.left)):u.scrollWidth;
l>f*.94&&n.style.setProperty("--lh-tex-scale",String(max(.5,f*.94/l)))}},
a=new ResizeObserver(([{contentRect:u}])=>{B.isParked||abs(u.width-(o??-1))<1||(o=u.width,r())}),
c=()=>{if(B.isParked)return;const u=one(s,t?".katex-display":".latex-tangle__stage, .formula-animation");u!==n&&(n&&a.unobserve(n),n=u,o=void 0,n&&a.observe(n))};
formulas.add(e),fitters.set(e,()=>{c(),r()}),c(),new MutationObserver(c).observe(s,{childList:!0,subtree:!0})},
styleWidget=e=>{const s=e.shadowRoot;if(!(B.isParked||!s)&&((e.localName==="marimo-tex"||e.localName==="marimo-anywidget")&&watchMath(e),!styled.has(s))){
if(styled.add(s),ensureSheet(),s.adoptedStyleSheets.push(widgetSheet),/^marimo-(range-)?slider$/.test(e.localName)&&e.dataset.showValue!=="true"&&(e.dataset.showValue="true"),e.localName==="marimo-slider"&&addPlayButton(e),e.localName==="marimo-matrix"){
const t=()=>{const n=one(s,"table");!n?.offsetWidth||!e.clientWidth||e.style.setProperty("--lh-matrix-scale",String(min(1,max(1,e.clientWidth-12)/n.offsetWidth)))};
new ResizeObserver(t).observe(e),new MutationObserver(t).observe(s,{childList:!0,subtree:!0})}
if(e.localName==="marimo-plotly"&&(plots??=new ResizeObserver(t=>{
if(!B.isParked)for(const{target:n,contentRect:o}of t)abs(o.width-(widths.get(n)??-1))<2||(widths.set(n,o.width),queuePlot(n,o.width))}),plots.observe(e),bindPlot(e),new MutationObserver(t=>{if(B.isParked)return;const n=bindPlot(e);
if(!n||locking.has(n)||pendingFits.has(e)||(checkPlot(e,n),pendingFits.has(e)))return;const o=".js-plotly-plot, .main-svg";
for(const r of t)if(r.type!=="attributes"){
for(const a of r.addedNodes)if(a.matches?.(o)||a.querySelector?.(o)){queuePlot(e,rect(e).width);return}}}).observe(s,{childList:!0,subtree:!0,attributes:!0,attributeFilter:["style","height","width"]})),(e.localName==="marimo-anywidget"||e.localName==="marimo-image-comparison")&&(peersRO??=new ResizeObserver(t=>{
if(!B.isParked)for(const{target:n,contentRect:o}of t){n.localName==="marimo-anywidget"&&!fitters.has(n)&&watchMath(n);const r=round(o.height);if(r<220||abs(r-(heights.get(n)??-1))<4)continue;heights.set(n,r);const a=n.closest?.(rowsCSS);
if(a?.querySelectorAll)for(const c of all(a,"marimo-plotly.lh-managed")){const u=rect(c).width;u>0&&queuePlot(c,u)}}}),peersRO.observe(e)),e.localName==="marimo-image-comparison"){let t;
const n=o=>{e.style.minHeight=round(o)+"px",e.style.setProperty("--lh-img-compare-height",e.style.minHeight)};
new ResizeObserver(([{contentRect:{width:o,height:r}}])=>{
B.isParked||(t!==void 0&&abs(o-t)>=2?(t=o,e.style.minHeight="",e.style.removeProperty("--lh-img-compare-height"),requestAnimationFrame(()=>{if(B.isParked)return;const a=rect(e);a.height>=64&&abs(a.width-t)<2&&n(a.height)})):r>=64&&(t??=o,n(r)))}).observe(e)}
if(e.localName==="marimo-form"){const t=()=>{B.isParked||installAll(e)};t(),new MutationObserver(t).observe(s,{childList:!0,subtree:!0})}
if(e.localName==="marimo-code-editor"&&s.addEventListener("keydown",t=>{
if(t.key==="Enter"&&(t.ctrlKey||t.metaKey)&&!t.isComposing){
const n=closestDeep(e,"marimo-form"),o=n?.shadowRoot?.querySelector('button[type="submit"], [data-testid="form-submit-button"], button:not([disabled])')??n?.shadowRoot?.querySelector("marimo-button")?.shadowRoot?.querySelector("button:not([disabled])");o&&(t.preventDefault(),t.stopPropagation(),o.click())}},!0),e.localName==="marimo-tabs"){let t=0;
const n=()=>{t=0,!B.isParked&&(installAll(e),composed.key="",compose(),queuePlots(closestDeep(e,rowsCSS)??e),refitMath())},o=()=>{t||(t=requestAnimationFrame(n))},
r=()=>{const c=lensKey(e),u=c?lensTabs.get(c):void 0;if(!u)return;
const i=[...all(s,'[role="tab"]')],f=i.find(l=>l.getAttribute("aria-selected")==="true"),d=i.find(l=>l.textContent?.trim()===u);d&&f!==d&&d.click()};
s.addEventListener("click",c=>{const u=c.composedPath().find(f=>f.getAttribute?.("role")==="tab"),i=c.isTrusted&&u&&lensKey(e);i&&lensTabs.set(i,u.textContent?.trim()??""),o()},!0),s.addEventListener("keydown",c=>{
/^Arrow(Left|Right|Up|Down)|Home|End$/.test(c.key)&&requestAnimationFrame(()=>{
const u=one(s,'[role="tab"][aria-selected="true"]'),i=u&&lensKey(e);i&&lensTabs.set(i,u.textContent?.trim()??""),o()})},!0);
const a=c=>{if(B.isParked)return;let u=!1;
for(const i of c){for(const f of i.addedNodes)inspect(f),u=!0;i.type==="attributes"&&(u=!0)}u&&o()};
new MutationObserver(a).observe(s,{childList:!0,subtree:!0,attributes:!0,attributeFilter:["hidden","data-state","aria-selected"]}),new MutationObserver(a).observe(e,{childList:!0,subtree:!0,attributes:!0,attributeFilter:["hidden","data-state","style"]}),requestAnimationFrame(()=>{r(),o()})}}},
install=e=>{e.shadowRoot?styleWidget(e):customElements.whenDefined(e.localName).then(()=>requestAnimationFrame(()=>styleWidget(e)))},installAll=e=>{for(const s of deep(widgets,e))install(s)},
inspect=e=>{if(e instanceof HTMLElement&&(e.localName==="img"&&raster(e),e.matches(widgets)&&install(e),e.childElementCount&&!e.closest(".js-plotly-plot, .katex")))for(const s of all(e,widgets+",img"))s.localName==="img"?raster(s):install(s)};
document.addEventListener("load",async e=>{
if(!(e.target.localName!=="script"||!e.target.src.endsWith("/mathjax/tex-mml-svg.js"))){await window.MathJax?.startup?.promise;
for(const s of deep("marimo-plotly")){const t=s.shadowRoot?.querySelector(".js-plotly-plot");
[...t?.querySelectorAll('text[data-math="N"]')??[]].some(o=>/\$[^$]+\$/.test(o.dataset.unformatted??"")&&!one(o.parentNode,'[data-math="Y"]'))&&await window.Plotly?.redraw?.(t)}}},!0),B.onReady=()=>{
inspect(document.body),syncMetrics(document.body),wrapPlotlyReact(),document.querySelector?.("marimo-plotly")&&queuePlots()},B.onMutation=e=>{
if(e.attributeName==="src"&&e.target.localName==="img"&&raster(e.target),!B.isParked){for(const s of e.addedNodes)inspect(s),syncMetrics(s);
if(e.type==="characterData"&&written.get(e.target)!==e.target?.data||e.type==="childList"&&e.target?.localName==="dd"){
const s=(e.type==="childList"?e.target:e.target?.parentElement)?.closest?.(metrics);s&&syncMetrics(s)}}
if(e.removedNodes?.length){pruneMetrics();for(const s of formulas)s.isConnected||formulas.delete(s);
composed.rows.length&&!B.isParked&&[...e.removedNodes].some(s=>s.matches?.("marimo-plotly")||s.querySelector?.("marimo-plotly"))&&compose()}},B.onResize=()=>{stopSmooth(),floors.clear(),queuePlots()},B.onPark=()=>{
stopPlaying?.(),stopSmooth(),plotFrame&&cancelAnimationFrame(plotFrame),plotFrame=0,pendingFits.clear()},B.onResume=e=>{e&&syncMetrics(document.body),installAll(),refitMath()},B.onLayout=()=>{fitted={key:""}},B.onRelayout=()=>queuePlots(),B.ready&&B.onReady();
})();
window.__lhExtEnd=1;
</script>'''`;
