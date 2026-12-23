import type {PluginFrontendContext, PluginQuestionEditorProps, PluginQuestionEditorHandle} from "learnharness-plugin-api";
import {SADDLE_ID,readSurface,surfaceHeight,surfaceLabel,validTick,validTrial,type Trial} from "./saddle.ts";

const toTick=(text:string):number|undefined=>{
  if(!text.trim()) return;
  const n=Number(text)*10; return validTick(n)?n||0:undefined;
};
const equalTrial=(a:Trial,b:Trial|undefined)=>!!b && a.surface===b.surface && a.xTicks===b.xTicks && a.yTicks===b.yTicks && a.alongX===b.alongX && a.alongY===b.alongY;
export function mountTrial(container:HTMLElement,props:PluginQuestionEditorProps):PluginQuestionEditorHandle {
  props.signal.throwIfAborted();
  const id=readSurface(props.input.payload), doc=container.ownerDocument, root=doc.createElement("fieldset");
  const add=<K extends keyof HTMLElementTagNameMap>(tag:K,text="",parent:HTMLElement=root)=>{
    const node=doc.createElement(tag);node.textContent=text;parent.append(node);return node;
  };
  add("legend","Explore the saddle");
  add("p",`f(x,y) = ${surfaceLabel(id)}. Find a point where the gradient length is at most 0.20 and classify its curvature along each axis. Tap the colored square or use the number fields. Attach a trial, then submit the question to share it. Editing an attached trial withdraws it.`);
  const canvas=add("canvas");
  canvas.width=canvas.height=164;canvas.style.cssText="width:164px;height:auto;max-width:100%;aspect-ratio:1;cursor:crosshair";
  canvas.setAttribute("aria-hidden","true");
  add("p","Horizontal: x; upward: y. Both run from −2 to 2. Blue is lower; orange is higher.");
  const number=(label:string)=>{const el=add("input","",add("label",label+" "));el.type="number";el.min="-2";el.max="2";el.step="0.1";el.value="-2";return el;};
  const x=number("x coordinate"),y=number("y coordinate");
  const bend=(axis:string)=>{
    const select=add("select","",add("label",`Curvature along ${axis} `));
    for(const [v,text] of [["","Choose…"],["rises","Bends upward"],["falls","Bends downward"]] as const)add("option",text,select).value=v;
    return select;
  };
  const sx=bend("x"),sy=bend("y"), controls=[x,y,sx,sy];
  const readout=add("p"),attach=add("button","Attach this trial"),remove=add("button","Remove attached trial"),preview=add("p");
  attach.type=remove.type="button";preview.setAttribute("aria-live","polite");
  let active=props.active,disposed=false,staged:Trial|undefined;
  const alive=()=>!disposed&&!props.signal.aborted&&active;
  const trial=():Trial|undefined=>{
    const t={version:1,surface:id,xTicks:toTick(x.value),yTicks:toTick(y.value),alongX:sx.value,alongY:sy.value};
    return validTrial(t,id)?t:undefined;
  };
  const background=doc.createElement("canvas");background.width=background.height=41;
  const bg=background.getContext("2d"),gx=canvas.getContext("2d");
  if(bg) for(let row=0;row<41;row++) for(let col=0;col<41;col++){
    const z=surfaceHeight(id,col-20,20-row), t=Math.min(1,Math.abs(z)/7), rgb=z<0?[32,96,159]:[181,96,27];
    bg.fillStyle=`rgb(${rgb.map(v=>Math.round(240+(v-240)*t)).join(",")})`;bg.fillRect(col,row,1,1);
  }
  const paint=()=>{
    const a=toTick(x.value), b=toTick(y.value);
    if(bg&&gx){
      gx.imageSmoothingEnabled=false;gx.drawImage(background,0,0,164,164);
      if(a!==undefined&&b!==undefined){gx.lineWidth=2;gx.strokeStyle="black";gx.strokeRect((a+20)*4-1,(20-b)*4-1,6,6);}
    }
    readout.textContent=a===undefined||b===undefined?"Choose each coordinate in steps of 0.1.":`Current point: (${a/10}, ${b/10}); f = ${surfaceHeight(id,a,b).toFixed(2)}.`;
    attach.disabled=!active||!trial();remove.disabled=!active||!staged;
    preview.textContent=staged?`Attached: x=${staged.xTicks/10}, y=${staged.yTicks/10}; along x: ${staged.alongX}, along y: ${staged.alongY}. Use Submit to share.`:"No trial attached.";
  };
  const events=new AbortController(),opts={signal:events.signal};
  const edit=()=>{
    if(!alive())return;
    // Do not silently leave the prior A eligible for a host-level Submit/⌘Enter while editing B.
    const withdraw=!!staged&&!equalTrial(staged,trial());
    if(withdraw)staged=undefined;
    paint();if(withdraw)props.onChange({status:"empty"});
  };
  for(const el of controls)el.addEventListener(el===x||el===y?"input":"change",edit,opts);
  canvas.addEventListener("click",e=>{
    if(!alive())return;
    const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;
    const pos=(n:number)=>Math.max(-20,Math.min(20,Math.floor(n*41)-20));
    x.value=String(pos((e.clientX-r.left)/r.width)/10);y.value=String(-pos((e.clientY-r.top)/r.height)/10);edit();
  },opts);
  attach.addEventListener("click",()=>{const t=trial();if(alive()&&t){staged=t;paint();props.onChange({status:"ready",value:t});}},opts);
  remove.addEventListener("click",()=>{if(alive()&&staged){staged=undefined;paint();props.onChange({status:"empty"});}},opts);
  function sync(answer:PluginQuestionEditorProps["answer"],initial=false) {
    const incoming=answer.status==="ready"&&validTrial(answer.value,id)?answer.value:undefined;
    if(initial&&incoming){x.value=String(incoming.xTicks/10);y.value=String(incoming.yTicks/10);sx.value=incoming.alongX;sy.value=incoming.alongY;}
    // Ignore delayed controlled echoes for a withdrawn or replaced attachment.
    if(initial || !incoming || (staged&&equalTrial(staged,incoming)))staged=incoming;
    root.disabled=!active;paint();
  }
  const dispose=()=>{disposed=true;events.abort();root.remove();props.signal.removeEventListener("abort",dispose);};
  sync(props.answer,true);container.append(root);props.signal.addEventListener("abort",dispose,{once:true});
  return {
    update(next){if(!disposed){active=next.active;sync(next.answer);}},
    focus(){if(alive())x.focus();},
    handleKeyDown(key){
      if(!alive())return "pass";
      const focused=(root.getRootNode() as Document|ShadowRoot).activeElement;
      const seq=[...controls,attach,remove].filter(el=>!el.disabled), i=seq.findIndex(el=>el===focused);
      if(i<0)return "pass";
      if(key==="Tab"&&i+1<seq.length){seq[i+1]!.focus();return "handled";}
      if(key==="Enter"){
        if(focused===attach)attach.click();else if(focused===remove)remove.click();
        return "handled"; // The host otherwise submits on ordinary Enter in any editable control.
      }
      return "pass";
    },dispose,
  };
}
export function registerSaddleRenderer(ctx:PluginFrontendContext):()=>void {
  return ctx.registerQuestionRenderer({id:SADDLE_ID,supportedContractVersions:[1],mountAnswerEditor:mountTrial,
    mountAnswered(container,props){
      const id=readSurface(props.input.payload);if(!validTrial(props.answer,id))return;
      const a=props.answer,el=container.ownerDocument.createElement("p"), g=props.grading&&"result" in props.grading?props.grading.result:undefined;
      let result="No recorded grade available.";
      if(g&&typeof g==="object"&&!Array.isArray(g)&&g.rubricVersion===1&&typeof g.meetsCriterion==="boolean")
        result=g.meetsCriterion?"Meets the stationarity and curvature criteria.":"Does not meet both stationarity and curvature criteria.";
      el.textContent=`Saved trial for f = ${surfaceLabel(id)}: (${a.xTicks/10}, ${a.yTicks/10}); along x: ${a.alongX}, along y: ${a.alongY}. ${result}`;
      container.append(el);return ()=>el.remove();
    }});
}
