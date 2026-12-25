// Private child protocol; never persist stdout (it contains a transient capability).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import readline from 'node:readline';
const [repo, data] = process.argv.slice(2);
const at = (p: string) => path.join(repo, p);
const load = (p: string) => import(pathToFileURL(at(p)).href);
const {MarimoRuntime} = await load('src/marimo-server.ts');
const {Store} = await load('src/store.ts');
const {buildTeacherInstructions}=await load('src/instructions.ts');
const {DEFAULT_SETTINGS} = await load('src/contract.ts');
const {build} = createRequire(at('package.json'))('esbuild');
const settings = {...DEFAULT_SETTINGS, trustLocalPython:true, sessionTtlSeconds:1};
const store = new Store(data), runtime=new MarimoRuntime(data,undefined,settings);
const output=(x:unknown)=>process.stdout.write(JSON.stringify(x)+'\n');
// Use the candidate's real tool renderer and stylesheet; only the SDK state transport is adapted.
const js=(await build({stdin:{contents:`import {toolRenderer} from './src/ui-card.ts';
window.mountBench=(record, runtime, settings, scheme) => {
 document.documentElement.classList.toggle('dark',scheme==='dark'); document.documentElement.style.colorScheme=scheme;
 const ctrl=new AbortController(); const state={loaded:true,loading:false,error:null,settings,runtime,visualizers:[record]};
 const store={state,subscribe(signal,fn){if(!signal.aborted)fn(state)},ensureReady:async()=>runtime};
 const detail={...record,visualizerId:record.id,sessionId:'bench',validationMs:0,warnings:[]};
 toolRenderer('marimo_create_visualizer',store).mount(document.querySelector('main').appendChild(document.createElement('section')),{state:'output-available',output:detail,signal:ctrl.signal});
 window.mountAgain=()=>mountBench(record,runtime,settings,scheme);
 return ()=>ctrl.abort(); };`,resolveDir:repo,loader:'ts'},bundle:true,platform:'browser',write:false,logLevel:'silent'})).outputFiles[0].text;
try {
 const state=await runtime.ensureStarted(settings);
 output({ready:true,prompt_chars:buildTeacherInstructions(settings).length,runtime:state,settings,python:runtime['python'],js,css:fs.readFileSync(at('src/styles.css'),'utf8')});
 for await (const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})) {
   const m=JSON.parse(line); if(m.op==='stop') break;
   try {const t=performance.now(),{code}=await runtime.normalizeCode(m.source);const begin=performance.now(), v=await runtime.validateCode(code);const end=performance.now();
     if(!v.ok) {output({ok:false,error:v.error,stage:v.stage}); continue;}
     const r=store.createVisualizer({title:m.title,summary:'Browser test lesson',sessionId:'bench',packages:[],code});
     output({ok:true,record:r,warnings:v.warnings,normalized:code,validation_ms:end-begin,prepare_ms:end-t});
   }catch(e){output({ok:false,error:String(e)})}
 }
}finally{await runtime.dispose()}
