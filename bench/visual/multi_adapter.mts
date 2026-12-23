// Stdout contains ephemeral runtime credentials. Never save the raw transport.
import path from 'node:path'; import fs from 'node:fs'; import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url'; import readline from 'node:readline';
const [repo, data]=process.argv.slice(2);const load=(s:string)=>import(pathToFileURL(path.join(repo,s)).href);
const {activate}=await load('src/backend.ts');const {build}=createRequire(path.join(repo,'package.json'))('esbuild');
const handlers=new Map(), notices:any[]=[];let tools:any;const ctrl=new AbortController();
const noop=()=>()=>{};
const dispose=activate({dataDirectory:data,signal:ctrl.signal,registerInstructions:noop,cleanup(){},
 events:{emit:(topic:string,data:any)=>notices.push({topic,data})},registerTools(t:any){tools=t;return ()=>{}},
 handle(op:string,fn:Function){handlers.set(op,fn);return ()=>{}}});
const js=(await build({stdin:{contents:`
import {toolRenderer} from './src/ui-card.ts';import {PluginStore} from './src/ui-state.ts';
window.installMulti=async function(details,scheme,layout){
 document.documentElement.classList.toggle('dark',scheme==='dark');document.documentElement.style.colorScheme=scheme;
 const c=new AbortController();let notify=()=>{};
 const bridge={signal:c.signal,onNotification(fn){notify=fn;return ()=>{}},onResync(){return ()=>{}},
 async call(op,input){const reply=await window.multiRpc(op,input);if(!reply.ok)throw Error(reply.error);
 for(const n of reply.notices||[])notify(n);return reply.result}};
 const store=new PluginStore(bridge);window.releaseMulti=()=>c.abort();window.flipTrust=()=>store.updateSettings({trustLocalPython:true});
 const root=document.querySelector('main');root.style.cssText='overflow:auto;height:100vh;';
 window.traceMulti=[];const t=performance.now();window.multiStart=t;
 window.addEventListener('message',e=>{const n=[...root.querySelectorAll('iframe')].find(n=>n.contentWindow===e.source);
 if(n&&e.origin===new URL(n.src).origin&&['lh-marimo-ready','lh-marimo-painted','lh-marimo-error','lh-marimo-settled'].includes(e.data?.type))
 window.traceMulti.push({card:n.closest('article')?.id,ms:Math.round(performance.now()-window.multiStart),type:e.data.type,error:String(e.data.message||'').slice(0,300)})},{signal:c.signal});
 for(const [key,detail] of details){const el=document.createElement('article');el.id=key;
 if(layout==='scroll'&&key===details.at(-1)[0])el.style.marginTop='1750px';root.append(el);
 toolRenderer('marimo_visualize',store,undefined,()=>{}).mount(el,{state:'output-available',output:detail,signal:c.signal})}
};`,resolveDir:repo,loader:'ts'},bundle:true,platform:'browser',write:false,logLevel:'silent'})).outputFiles[0].text;
const emit=(x:unknown)=>process.stdout.write(JSON.stringify(x)+'\n');
try{
 emit({js,css:fs.readFileSync(path.join(repo,'src/styles.css'),'utf8')});
 for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
 const m=JSON.parse(line);if(m.op==='stop')break;notices.length=0;
 try{let result;
 if(m.op==='fixture'){const tool=tools.create({chatId:'public-multi'}).find((t:any)=>t.name==='marimo_visualize');
 const r=await tool.execute('bench',m.args,ctrl.signal);if(!r.details?.visualizerId)throw Error('Fixture admission: '+JSON.stringify(r.details));result=r.details;
 }else{const fn=handlers.get(m.op);if(!fn)throw Error('Unknown test RPC');result=await fn(m.input)}
 emit({ok:true,result,notices});
 }catch(e){emit({ok:false,error:String(e)})}
 }
}finally{await dispose()}
