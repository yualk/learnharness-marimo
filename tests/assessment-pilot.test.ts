import test from "node:test";
import assert from "node:assert/strict";
import type {PluginBackendContext,PluginFrontendContext,PluginQuestionEditorProps,PluginQuestionTypeDefinition} from "learnharness-plugin-api";
import {registerSaddleQuestion} from "../src/assessment/backend.ts";
import {mountTrial,registerSaddleRenderer} from "../src/assessment/frontend.ts";
import {gradeTrial,surfaceHeight,validTrial,SADDLE_ID,type Trial} from "../src/assessment/saddle.ts";
import {getWidgetHelp,buildTeacherInstructions} from "../src/instructions.ts";
import {DEFAULT_SETTINGS} from "../src/contract.ts";

const exact:Trial={version:1,surface:0,xTicks:5,yTicks:-5,alongX:"rises",alongY:"falls"};
test("stationarity AND curvature required on three replayable surfaces",()=>{
  for(const [surface,xTicks,yTicks,alongX,alongY] of [[0,5,-5,"rises","falls"],[1,-7,3,"falls","rises"],[2,0,0,"rises","falls"]] as const){
    const t={version:1,surface,xTicks,yTicks,alongX,alongY}, score=(v:unknown)=>gradeTrial({surface},v);
    assert.equal(score(t).meetsCriterion,true);assert.ok(score(t).hessianXX*score(t).hessianYY<0);
    assert.equal(score({...t,xTicks:xTicks+1}).meetsCriterion,true);
    assert.equal(score({...t,xTicks:xTicks+1,yTicks:yTicks+1}).stationary,false);
    assert.equal(score({...t,alongX:alongY}).meetsCriterion,false);
    assert.equal(surfaceHeight(surface,xTicks+1,yTicks)>surfaceHeight(surface,xTicks,yTicks),alongX==="rises");
    assert.deepEqual(score(t),score(JSON.parse(JSON.stringify(t))));
  }
});
test("strict finite snapshot: no extra keys, wrong surface, excessive/invalid input",()=>{
  for(const v of [null,[],{},NaN,{...exact,surface:2},{...exact,xTicks:1.51},{...exact,version:2},{...exact,xTicks:-21},{...exact,yTicks:Infinity},{...exact,extra:"x".repeat(4096)},{...exact,alongX:"up"}]){
    assert.equal(validTrial(v,0),false); assert.throws(()=>gradeTrial({surface:0},v));
  }
  assert.throws(()=>gradeTrial({surface:8},exact));assert.throws(()=>gradeTrial({surface:0,extra:1},exact));assert.ok(JSON.stringify(exact).length<2048);
});
test("pedagogy is retrieved on demand without disturbing the catalog prefix or standing prompt",()=>{
  assert.match(getWidgetHelp(),/^Available widgets: chartpuck/);
  assert.match(getWidgetHelp(["predict"]),/Skip prediction and explore/);
  assert.match(getWidgetHelp(["reference"]),/identical axes/);assert.match(getWidgetHelp(["assessment"]),/ordinary marimo/);
  assert.doesNotMatch(getWidgetHelp(),/Skip prediction and explore/);
  for(const preferOverDemo of [true,false]){const s=buildTeacherInstructions({...DEFAULT_SETTINGS,preferOverDemo});assert.ok(s.length<=2750);assert.doesNotMatch(s,/marimo_saddle_question/);}
});
test("same versioned saddle identity registered on both sides; accepted only as a teaching question",()=>{
  const off=()=>{};let definition:PluginQuestionTypeDefinition|undefined, renderer:string|undefined;
  assert.equal(registerSaddleQuestion({registerQuestionType:(d:PluginQuestionTypeDefinition)=>{definition=d;return off;}} as PluginBackendContext),off);
  assert.equal(registerSaddleRenderer({registerQuestionRenderer:d=>{renderer=d.id;return off;}} as PluginFrontendContext),off);
  assert.equal(definition?.id,SADDLE_ID);assert.equal(renderer,SADDLE_ID);assert.equal(definition?.contractVersion,1);
  assert.ok(definition?.teach);assert.equal(definition?.probe,undefined);assert.ok(definition?.gradeAnswer);
});
class El extends EventTarget {
  children:El[]=[];parent?:El;ownerDocument={createElement:(tag:string)=>new El(tag)};
  value="";textContent="";type="";disabled=false;style={cssText:""};activeElement?:El;
  constructor(public tag:string){super();}
  append(el:El){this.children.push(el);el.parent=this;}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);}
  getRootNode():El{return this.parent?this.parent.getRootNode():this;}
  focus(){this.getRootNode().activeElement=this;}click(){this.dispatchEvent(new Event("click"));}
  getBoundingClientRect(){return {width:164,height:164,left:0,top:0};}getContext(){return null;}setAttribute(){}
  all(tag:string):El[]{return [...(this.tag===tag?[this]:[]),...this.children.flatMap(c=>c.all(tag))];}
}
test("editing A to B withdraws A; ordinary Enter never falls through to host Submit, dirty B is never published",()=>{
  const ctl=new AbortController(),changes:PluginQuestionEditorProps["answer"][]=[],container=new El("div");
  const props:PluginQuestionEditorProps={input:{type:"check",nodeId:"lesson",question:"Locate and classify.",payload:{surface:0}},chatId:"A",questionId:"Q1",contractVersion:1,variant:"teach",signal:ctl.signal,active:true,answer:{status:"empty"},onChange:v=>changes.push(v)};
  const mounted=mountTrial(container as unknown as HTMLElement,props);
  const [x,y]=container.all("input"),[sx,sy]=container.all("select"),[attach,remove]=container.all("button");
  assert.ok(x&&y&&sx&&sy&&attach&&remove);
  const gradeable=()=>changes.at(-1)?.status==="ready";
  let hostSubmits=0;
  const hostEnter=()=>{if(mounted.handleKeyDown?.("Enter")!=="handled" && gradeable())hostSubmits++;};
  x.value="0.5";y.value="-0.5";sx.value="rises";sy.value="falls";sy.dispatchEvent(new Event("change"));
  assert.equal(changes.length,0);mounted.focus();assert.equal(container.activeElement,x);
  for(const next of [y,sx,sy,attach]){assert.equal(mounted.handleKeyDown?.("Tab"),"handled");assert.equal(container.activeElement,next);}
  hostEnter();assert.deepEqual(changes,[{status:"ready",value:exact}]);assert.equal(hostSubmits,0);
  for(const el of [x,y,sx,sy]){el.focus();hostEnter();}assert.equal(hostSubmits,0);
  x.value="1";x.dispatchEvent(new Event("input"));assert.deepEqual(changes[1],{status:"empty"});assert.equal(gradeable(),false);
  // A stale controlled echo never visually re-stages A or publishes B; an external submit shortcut has no ready answer.
  mounted.update({active:true,answer:changes[0]!});assert.equal(remove.disabled,true);
  x.focus();hostEnter();assert.equal(hostSubmits,0);assert.equal(changes.length,2);
  // Pointer-select the same coordinates as keyboard A; only the explicit Attach populates host state.
  const e=Object.assign(new Event("click"),{clientX:102,clientY:102});
  container.all("canvas")[0]!.dispatchEvent(e);assert.equal(changes.length,2);attach.click();assert.deepEqual(changes[2],changes[0]);
  assert.equal(gradeable(),true);attach.focus();assert.equal(mounted.handleKeyDown?.("Tab"),"handled");assert.equal(container.activeElement,remove);assert.equal(mounted.handleKeyDown?.("Tab"),"pass");
  hostEnter();assert.deepEqual(changes[3],{status:"empty"});assert.equal(hostSubmits,0);
  mounted.update({active:false,answer:{status:"empty"}});attach.click();ctl.abort();attach.click();assert.equal(changes.length,4);assert.equal(container.children.length,0);
  const next=mountTrial(container as unknown as HTMLElement,{...props,chatId:"B",questionId:"Q2",signal:new AbortController().signal});
  assert.equal(container.all("button")[1]?.disabled,true);assert.equal(changes.length,4);next.dispose();
});
