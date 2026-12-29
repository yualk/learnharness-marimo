/** Real marimo/Chrome drag regression gate. pnpm run verify:drag [--json] */
import { setTimeout as delay } from 'node:timers/promises';
import { withIframe, probe, press } from './verify-iframe-invariants.mjs';

const control = String.raw`
knob = lh_formula(r"t = \tangle{t}", t=(0.0, 0.0, 8.0, 0.1, "gold"))
knob
# %%
t = float(knob.values["t"])
`;
const notebooks = {
  mass: control + `
def mass_at(u):
    return [0.2 + 0.05*u, 0.5 - 0.03*u, 0.3 - 0.02*u]
labels = ["A", "B", "C"]
mass = mass_at(t)
bars = go.Figure()
bars.add_bar(name="Base", x=labels, y=mass_at(0), opacity=0.35)
bars.add_bar(name="Updated", x=labels, y=mass, text=[f"{v:.1%}" for v in mass], textposition="outside")
bars.update_layout(barmode="overlay", xaxis_type="category", xaxis_range=[-0.5, 2.5], yaxis_range=[0, 0.8], showlegend=False)
trajectory = go.Figure()
times = [i / 10 for i in range(81)]
for i in range(3):
    trajectory.add_scatter(x=times, y=[mass_at(u)[i] for u in times], mode="lines", name=labels[i])
for i in range(3):
    trajectory.add_scatter(x=[t], y=[mass[i]], mode="markers", marker_size=10)
trajectory.add_vline(x=t, line_dash="dot")
trajectory.update_layout(xaxis_range=[-1, 9], yaxis_range=[0, 0.8], showlegend=False)
readings = lh_metrics(("Target", f"{mass[0]:.3f}"), ("B", f"{mass[1]:.3f}"), ("C", f"{mass[2]:.3f}"), ("Total mass", "1.000"))
mo.vstack([mo.hstack([lh_plotly(bars, height=340), lh_plotly(trajectory, height=340)], widths="equal"), readings])
`,
  native: `
slider = mo.ui.slider(0, 8, step=0.1, value=0.0, show_value=True, full_width=True)
slider
# %%
s = float(slider.value)
curves = go.Figure()
xs = [i / 10 for i in range(81)]
for offset in [0, 1, 2]:
    curves.add_scatter(x=xs, y=[offset + 0.1*x*x + s for x in xs], mode="lines", line_simplify=False)
curves.add_scatter(x=[s], y=[1 + s + 0.1*s*s], mode="markers", marker_size=12)
curves.update_layout(xaxis_range=[-1,9], yaxis_range=[-1,18], showlegend=False)
lh_plotly(curves, height=360)
`,
  compatibility: control + `
auto = go.Figure(go.Scatter(x=[1,2,3], y=[1,2,3+t], mode="lines+markers"))
logplot = go.Figure(go.Scatter(x=[1,2,3], y=[1,2,3+t], mode="lines+markers"))
# Both 2D axes must change range: a fixed-range log trace can legitimately glide.
logplot.update_yaxes(type="log", autorange=True)
surface = go.Figure(go.Surface(z=[[0,1],[2,3+t]], showscale=False))
mo.hstack([lh_plotly(auto, height=320), lh_plotly(logplot, height=320), lh_plotly(surface, height=320)], widths="equal")
`,
};

// Never wrap Plotly: compare the painted SVG with independent reduced-motion renders.
const install = (name, park) => `(async () => {
  ${probe}
  const native = ${name === 'native'}, mass = ${name === 'mass'}, park = ${park};
  const control = await waitFor(() => deep(native ? 'marimo-slider' : 'marimo-anywidget').find(el =>
    visible(el.shadowRoot?.querySelector(native ? '[role=slider]' : '.katex-html [data-tangle-param="t"]'))));
  if (!control) throw Error('No visible ${name} control');
  const thumb = () => control.shadowRoot.querySelector(native ? '[role=slider]' : '.katex-html [data-tangle-param="t"]');
  const value = () => Number(native ? thumb()?.getAttribute('aria-valuenow') : thumb()?.textContent);
  const plots = () => [...document.querySelectorAll('marimo-plotly')].map(el => el.shadowRoot?.querySelector('.js-plotly-plot'));
  const samples = [], changes = [];
  let constantPulsed = false;
  if (mass) new MutationObserver(records => {
    for (const {target,oldValue} of records) {
      if (target.tagName === 'DD' && target.previousElementSibling?.textContent === 'Total mass' &&
        (target.classList.contains('lh-metric-live') || oldValue?.includes('lh-metric-live'))) constantPulsed = true;
    }
  }).observe(document.body, {subtree:true,attributes:true,attributeFilter:['class'],attributeOldValue:true});
  let prev = value(), parkedAt = null, frame;
  new MutationObserver(() => {
    const v = value();
    if (Number.isFinite(v) && v !== prev) changes.push({t:performance.now(), value:prev=v});
  }).observe(control.shadowRoot, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:['aria-valuenow']});
  const point = () => {
    const r = thumb().getBoundingClientRect();
    return {x:r.x+r.width/2, y:r.y+r.height/2};
  };
  const snapshot = () => {
    const ps = plots();
    const p = ps.at(-1), rect = p?.querySelector('.nsewdrag')?.getBoundingClientRect();
    const markers = [...(p?.querySelectorAll('.scatterlayer path.point') ?? [])];
    const lines = [...(p?.querySelectorAll('.scatterlayer .js-line') ?? [])];
    const bar = ps[0]?.querySelectorAll('.barlayer .trace')[1]?.querySelector('.point');
    const vline = p?.querySelector('.shapelayer path');
    const metrics = [...document.querySelectorAll('dl dd')];
    if (!rect?.height || markers.length !== (mass ? 3 : 1) || lines.length !== 3 ||
      (mass && (!bar?.querySelector('path') || !vline || metrics.length !== 4))) return null;
    const xy = el => { const r = el.getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]; };
    const coords = markers.flatMap(xy);
    const s = {t:performance.now(), markerX:coords[0], coords, rPlotH:rect.height, rPlotBot:rect.bottom,
      lineY:lines.map(el => el.getBoundingClientRect().top)};
    if (native) {
      const {xaxis,yaxis} = p._fullLayout;
      s.markerTarget = rect.left + xaxis.d2p(p.data[3].x[0]);
      s.lineTargets = p.data.slice(0,3).map(trace => rect.top + yaxis.d2p(trace.y.at(-1)));
    }
    if (mass) Object.assign(s, {barH:bar.querySelector('path').getBoundingClientRect().height,
      barText:bar.querySelector('text')?.textContent, vlineX:xy(vline)[0],
      targetMetric:metrics[0].textContent, constMetric:metrics[3].textContent,
      metrics:metrics.map(el => el.textContent), pulsed:metrics[3].classList.contains('lh-metric-live')});
    return s;
  };
  const callbackMs = [];
  let previous = window.__lhSmoothStats;
  const tick = () => {
    const stats = window.__lhSmoothStats;
    if (stats && stats.frames === previous.frames + 1) callbackMs.push(stats.totalMs - previous.totalMs);
    previous = stats;
    const s = snapshot();
    samples.push(s);
    if (park && s) s.smoothFrames = stats?.frames;
    if (park && !parkedAt && s && s.barH > samples[0].barH + 0.5 && s.barH < samples[0].barH*2.5 - 0.5) {
      parkedAt = s.t;
      parent.postMessage({type:'probe-park'}, '*');
    }
    frame = requestAnimationFrame(tick);
  };
  const compat = () => {
    const [a,b,c] = plots();
    if (!a?._fullLayout || !b?._fullLayout || !c?._fullLayout || !c.querySelector('canvas')) return null;
    const charts = [a,b].map(p => {
      const axis = p._fullLayout.yaxis;
      const path = p.querySelector('.js-line');
      const marker = p.querySelectorAll('path.point')[2];
      return {data:p.data[0].y, type:axis.type, range:axis.range, line:path?.getAttribute('d'),
        marker:marker?.getAttribute('transform'), expectedY:axis.d2p(9)};
    });
    const bad = [a,b,c].some(p => [...p.querySelectorAll('svg *')].some(el =>
      [...el.attributes].some(attr => /NaN|Infinity|undefined/.test(attr.value))));
    return {charts, z:c.data[0].z, surface:c._fullLayout.scene?._scene?.glplot != null, bad};
  };
  await document.fonts.ready;
  if (!await waitFor(native || mass ? snapshot : compat, 6000)) throw Error('Missing ${name} plot geometry: ' + JSON.stringify(plots().map(p=>[p?.data?.length,p?.querySelectorAll('path.point').length,p?.querySelectorAll('.js-line').length,p?.querySelectorAll('canvas').length])));
  window.__drag = {point, compat, changes, snapshot, start:tick,
    stop:() => {cancelAnimationFrame(frame); return {samples,changes,parkedAt,constantPulsed,callbackMs,stats:window.__lhSmoothStats};}};
  const track = native && [...control.shadowRoot.querySelectorAll('[data-orientation=horizontal]')].find(el => el.contains(thumb()) && el.clientWidth > 80);
  if (native && !track) throw Error('Missing slider track: '+thumb().parentElement.parentElement.outerHTML.slice(0,1000));
  return {width:native ? track.getBoundingClientRect().width : 240, inset:native ? point().x-track.getBoundingClientRect().left : 0,
    origin:performance.timeOrigin, reduced:matchMedia('(prefers-reduced-motion: reduce)').matches};
})()`;

const violations = [], runs = {};
const check = (label, ok) => { if (!ok) violations.push(label); };
const span = a => Math.max(...a) - Math.min(...a);
const geometry = s => [s.barH, s.vlineX, ...s.coords, ...s.lineY].filter(x => x !== undefined);
const errorPx = (a,b) => Math.max(...geometry(a).map((v,i) => Math.abs(v - geometry(b)[i])));
const exact = (a,b) => errorPx(a,b) <= 0.5 && a.barText === b.barText && JSON.stringify(a.metrics) === JSON.stringify(b.metrics);
const intermediate = (a,b,v) => v > Math.min(a,b)+0.01 && v < Math.max(a,b)-0.01;

async function benchmark(cdp, open) {
  const handleContext = cdp.onEvent;
  const posts = [], sockets = [], errors = [];
  cdp.onEvent = (method, p) => {
    handleContext(method,p);
    if (method === 'Network.requestWillBeSent' && p.request.method === 'POST') {
      posts.push({wall:p.wallTime*1000, time:p.timestamp*1000, path:new URL(p.request.url).pathname, body:p.request.postData ?? ''});
    }
    if (method === 'Network.webSocketFrameReceived') sockets.push(p.timestamp*1000);
    if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map(a => a.value ?? a.description).join(' '));
  };
  await cdp.send('Network.enable');
  async function run(label, name, reduce, reverse, park = false) {
    errors.length = 0;
    const ctx = await open(name, 1280, 'dark', {main:true, reduce});
    const evaluate = expr => cdp.eval(expr,ctx);
    if (park) await cdp.eval(`window.addEventListener('message', e => {
      if (e.source === document.getElementById('f').contentWindow && e.data?.type === 'probe-park') {
        e.source.postMessage({type:'lh-marimo-parked'}, '*');
        window.__sentPark = true;
      }
    })`);
    const {width,inset,origin,reduced} = await evaluate(install(name, park));
    check(label+': motion preference', reduced === reduce);
    const compat = name === 'compatibility';
    const before = compat ? await evaluate('__drag.compat()') : await evaluate('__drag.start()');
    const drag = await press(cdp, ctx, '__drag.point()');
    posts.length = sockets.length = 0;
    if (reverse) {
      const start = performance.now();
      for (let i=1; i<=20; i++) {
        const offset = (10-Math.abs(10-i))*width/10-inset;
        await drag.move(offset);
        await delay(Math.max(0, start+i*16-performance.now()));
      }
      await drag.release(-inset);
    } else {
      await drag.move(180);
      // Keep the pointer down past the old debounce window: release also flushes saves.
      await delay(100);
      await drag.release(180);
    }
    await delay(1000);
    if (compat) {
      const result = await evaluate('__drag.compat()');
      const stats = await evaluate('window.__lhSmoothStats');
      runs[label] = {result, stats, errors:[...errors]};
      check('compatibility: missing __lhSmoothStats', !!stats);
      check('compatibility: unexpected interpolation', stats?.frames === 0);
      check('compatibility: clean SVG and runtime', result && !result.bad && !errors.length);
      check('compatibility: surface', result?.surface && JSON.stringify(result.z) === '[[0,1],[2,9]]');
      check('compatibility: axes', result?.charts.every((chart,i) =>
        chart.type === (i === 0 ? 'linear' : 'log') && chart.range[1] > before.charts[i].range[1]));
      check('compatibility: exact lines and markers', result?.charts.every((c,i) => JSON.stringify(c.data) === '[1,2,9]' && c.line && c.line !== before.charts[i].line && Math.abs(Number(c.marker?.split(',')[1]?.replace(')',''))-c.expectedY) <= 0.5));
      return;
    }
    const data = await evaluate('__drag.stop()');
    const {samples,changes,stats,parkedAt} = data;
    const frames = samples.filter(Boolean), first = frames[0], last = frames.at(-1);
    const post = posts.find(p => /"values"\s*:\s*\{\s*"t"\s*:\s*(?:[1-9]|0\.[1-9])/.test(p.body));
    const report = runs[label] = {frames:frames.length, missing:samples.length-frames.length,
      changes, first,last,stats, errors:[...errors],
      postMs:posts.map(p=>p.wall-origin), wsMs:post ? sockets.filter(t=>t>=post.time).map(t=>t-post.time) : [],
      tangleDomToPostMs:post && changes.length ? post.wall-origin-changes[0].t : null,
      innerPlotBouncePx:Math.max(...['rPlotH','rPlotBot'].map(k=>span(frames.map(s=>s[k])))),
      constMetricNeverPulsed:!data.constantPulsed && frames.every(s=>!s.pulsed && (name !== 'mass' || s.constMetric === '1.000'))};
    if (!post && name === 'mass') report.postDiagnostics = posts.slice(0,3).map(p=>[p.path,p.body.slice(0,350)]);
    check(label+': runtime errors', errors.length === 0);
    check(label+': uninterrupted samples', frames.length === samples.length && frames.length > 2);
    check(label+': plot bounce', report.innerPlotBouncePx === 0);
    check(label+': constant', report.constMetricNeverPulsed);
    if (name === 'mass') {
      check(label+': changed POST and WS', report.tangleDomToPostMs != null && report.wsMs.length);
      check(label+': leading edge', report.tangleDomToPostMs >= -1 && report.tangleDomToPostMs <= 20);
    }
    if (!reduce) {
      if (!stats) throw Error('missing window.__lhSmoothStats');
      const costs = data.callbackMs.sort((a,b)=>a-b);
      report.smoothCallbackP95Ms = costs[Math.ceil(costs.length*0.95)-1] ?? null;
      report.smoothCallbackAvgMs = stats.frames ? stats.totalMs / stats.frames : null;
      report.smoothCallbackMaxMs = stats.maxMs;
      check(label+': callback cost', (park || stats.frames > 0) && report.smoothCallbackAvgMs <= 2 && stats.maxMs <= 6);
    }
    const target = reverse ? first : reduce ? last : runs.rawJump.last;
    report.groundTruthErrorPx = errorPx(last,target);
    check(label+': exact settle', exact(last,target));
    if (reverse) {
      const peak = Math.max(...frames.map(s=>s.markerX));
      const peakIndex = frames.findIndex(s=>s.markerX === peak);
      const turn = changes.findIndex(s=>s.value === 8);
      const reversed = frames.slice(peakIndex).find(s=>s.markerX < peak-0.5);
      const returned = frames.slice(peakIndex).find(s=>s.t >= changes.at(-1)?.t && exact(s,first));
      report.reversalLagMs = reversed && turn >= 0 ? reversed.t-changes[turn].t : null;
      report.returnLagMs = returned && changes.length ? returned.t-changes.at(-1).t : null;
      check(label+': full reversal', turn >= 0 && changes.at(-1)?.value === 0 && peak > first.markerX+5 &&
        Number.isFinite(report.reversalLagMs) && report.reversalLagMs >= 0 && report.returnLagMs != null);
      if (name === 'native') {
        const glide = frames.filter(s => Math.abs(s.markerX-s.markerTarget)>0.5 && s.lineY.every((y,i)=>Math.abs(y-s.lineTargets[i])>0.5));
        report.glideFrames = glide.length;
        check('native: curves and marker glide', glide.length >= 2 && new Set(glide.map(s=>s.markerX)).size >= 2);
        check('native: exact target', Math.abs(last.markerX-last.markerTarget)<=0.5 && last.lineY.every((y,i)=>Math.abs(y-last.lineTargets[i])<=0.5));
      }
    } else {
      check(label+': mass truth', changes.at(-1)?.value === 6 && last.barText === '50.0%' && JSON.stringify(last.metrics) === '["0.500","0.320","0.180","1.000"]' && last.barH > first.barH && last.markerX > first.markerX && last.vlineX > first.vlineX);
      const bar = s=>intermediate(first.barH,target.barH,s.barH);
      const metric = s=>intermediate(+first.targetMetric,+target.targetMetric,+s.targetMetric);
      report.intermediateFrames = frames.filter(s=>reduce ? bar(s)||metric(s)||intermediate(first.markerX,target.markerX,s.markerX)||intermediate(first.vlineX,target.vlineX,s.vlineX) : bar(s)&&metric(s)).length;
      report.jumpTrace = frames.filter((s,i)=> !i || s.barH !== frames[i-1].barH || s.targetMetric !== frames[i-1].targetMetric).map(s=>[s.t,s.barH,s.targetMetric,s.markerX]);
      report.overshootPx = Math.max(0,...frames.flatMap((s,i)=>['barH','markerX','vlineX'].map(k=>Math.max((frames[i-1]??first)[k]-s[k],s[k]-target[k]))));
      check(label+': monotonic', report.overshootPx <= 0.5);
      if (label === 'smoothJump') {
        report.metricMonotonic = frames.every((s,i) => {
          const value = Number(s.targetMetric);
          return Number.isFinite(value) && value >= Number((frames[i-1] ?? first).targetMetric) && value <= Number(target.targetMetric);
        });
        check(label+': metric monotonic', report.metricMonotonic);
      }
      if (!park) check(label+': intermediate frames', reduce ? report.intermediateFrames === 0 : report.intermediateFrames >= 2);
    }
    if (!reduce) {
      await delay(park ? 1000 : 1500);
      const idle = await evaluate('({stats:window.__lhSmoothStats, snapshot:__drag.snapshot()})');
      report.idleSmoothFramesAfterSettle = idle.stats.frames-stats.frames;
      check(label+': idle', report.idleSmoothFramesAfterSettle === 0 && exact(idle.snapshot,target));
      if (park) {
        const parkIndex = samples.findIndex(s=>s?.t === parkedAt);
        const after = samples.slice(parkIndex + 1);
        report.parkRestoresExactTruth = parkIndex >= 0 && await cdp.eval('window.__sentPark === true') &&
          after.length > 0 && after.every(s=>s && exact(s,target) && s.smoothFrames === stats.frames) &&
          !stats.activePlots && !stats.activeMetrics && report.idleSmoothFramesAfterSettle === 0;
        check('park: restored', report.parkRestoresExactTruth);
      }
    }
  }
  for (const args of [['rawJump','mass',true,false],['smoothJump','mass',false,false],['rawReverse','mass',true,true],['smoothReverse','mass',false,true],['native','native',false,true],['compatibility','compatibility',false,false],['park','mass',false,false,true]]) {
    try { await run(...args); }
    catch (error) { violations.push(args[0]+': '+error.message); }
  }
  for (const [key,limit] of [['reversal',20],['return',34]]) {
    const raw = runs.rawReverse?.[key+'LagMs'], smooth = runs.smoothReverse?.[key+'LagMs'];
    const added = runs[key+'AddedLagMs'] = raw != null && smooth != null ? smooth-raw : null;
    check(key+' added lag', added != null && added <= limit);
  }
}
try { await withIframe(notebooks,benchmark); }
catch (error) { violations.push(error.stack); }
const summary = {
  jumpIntermediateFrames:runs.smoothJump?.intermediateFrames,
  reducedMotionIntermediateFrames:runs.rawJump?.intermediateFrames,
  rawReversalLagMs:runs.rawReverse?.reversalLagMs, smoothReversalLagMs:runs.smoothReverse?.reversalLagMs,
  reversalAddedLagMs:runs.reversalAddedLagMs,
  rawReturnLagMs:runs.rawReverse?.returnLagMs, smoothReturnLagMs:runs.smoothReverse?.returnLagMs,
  returnAddedLagMs:runs.returnAddedLagMs, parkRestoresExactTruth:runs.park?.parkRestoresExactTruth,
};
console.log(JSON.stringify({violations,summary,runs}, (_,v)=>typeof v === 'number' ? Math.round(v*1000)/1000 : v, process.argv.includes('--json') ? 0 : 2));
if (violations.length) process.exitCode = 1;
