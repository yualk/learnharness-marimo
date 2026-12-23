// Inspect *rendered* required text and controls including open shadow roots. Raster leaves are unresolved, not passes.
// Evaluated in the document under test; all coordinates are in this frame's own CSS coordinate space.
({zone, essential, width})=>{
 const issues=[],unknown=[],tested=[],boxes=[];
 function parents(n){const a=[];while(n){if(n.nodeType===1)a.push(n);n=n.parentElement || n.getRootNode?.().host}return a}
 function nodes(root){return [...root.querySelectorAll('*')].flatMap(el=>[el,...(el.shadowRoot?nodes(el.shadowRoot):[])])}
 function rgba(s){const a=/^rgba?\(([^)]+)\)$/.exec(s||'');if(!a)return null;const nums=a[1].replaceAll(',',' ').replace('/',' ').trim().split(/\s+/).map(Number);return nums.length>=3&&nums.every(Number.isFinite)?[...nums.slice(0,3),nums[3]??1]:null}
 function over(f,b){return f.slice(0,3).map((x,i)=>x*f[3]+b[i]*(1-f[3]))}
 function lum(a){return a.slice(0,3).map(x=>(x/=255)<=0.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0)}
 function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}
 const core=document.querySelector(zone);if(!core)return {issues:['missing scope'],unknown:[],tested:0};
 const all=[core,...nodes(core)],visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible'&&parents(el).every(x=>getComputedStyle(x).opacity!=='0');
 const vw=document.documentElement.clientWidth;
 if(document.documentElement.scrollWidth>vw+1)issues.push('document overflow');
 for(const el of all){if(!visible(el))continue;
   const svg=el.namespaceURI?.includes('svg'), name=el.localName.toLowerCase();
   if(['script','style','option','title','defs','clippath','desc','metadata'].includes(name))continue;
   // Ignore implementation-only SVG layout metadata, zero-area elements and intentionally screen-reader-only text.
   const er=el.getBoundingClientRect();if(er.width<=1||er.height<=1)continue;
   const isText=svg?name==='text':Array.from(el.childNodes).some(n=>n.nodeType===3&&n.textContent.trim());
   const graphic=essential&&el.matches(essential);
   if(!isText&&!graphic)continue;
   const css=getComputedStyle(el), id=(el.getAttribute('aria-label') || el.textContent?.trim().slice(0,48) || name);
   let rect=er;if(!svg&&isText){let rs=[];for(const nd of el.childNodes){if(nd.nodeType!==3||!nd.textContent.trim())continue;const r=document.createRange();r.selectNodeContents(nd);rs.push(...r.getClientRects())}if(!rs.length)continue;
     rect={left:Math.min(...rs.map(r=>r.left)),top:Math.min(...rs.map(r=>r.top)),right:Math.max(...rs.map(r=>r.right)),bottom:Math.max(...rs.map(r=>r.bottom))};}
   if(rect.right<rect.left+1||rect.bottom<rect.top+1)continue;
   if(rect.left< -1||rect.right>vw+1)issues.push('clipped horizontally: '+id);
   const chain=parents(el);for(const p of chain){
    if(p===document.body||p===document.documentElement)continue;const ps=getComputedStyle(p),pr=p.getBoundingClientRect();
    if(['hidden','clip'].includes(ps.overflowX)&&(rect.left<pr.left-1||rect.right>pr.right+1))issues.push('ancestor clips x: '+id);
    if(['hidden','clip'].includes(ps.overflowY)&&(rect.top<pr.top-1||rect.bottom>pr.bottom+1))issues.push('ancestor clips y: '+id);
   }
   let bg=null;for(const p of [...chain].reverse()){const z=getComputedStyle(p),v=rgba(z.backgroundColor);if((z.backgroundImage!=='none'||z.opacity!=='1')&&p!==el){bg=null;continue}if(v?.[3]===1)bg=v;else if(v&&bg)bg=over(v,bg)}
   const paintComplex=chain.some(p=>{const z=getComputedStyle(p);return z.opacity!=='1'||z.filter!=='none'||z.mixBlendMode!=='normal'||z.backgroundImage!=='none'});
   if(paintComplex || (svg && (css.fillOpacity!=='1'||css.strokeOpacity!=='1'||el.closest('.main-svg,.vega-embed'))))bg=null;
   let fg=rgba(svg?(css.fill==='none'?css.stroke:css.fill):css.color);
   if(graphic && !svg && !isText) {unknown.push('native/non-text control contrast requires pixels: '+id);continue;}
   if(!bg||!fg){unknown.push('unresolved foreground/background: '+id)}else{const r=ratio(over(fg,bg),bg);tested.push(r);if(r<(isText?4.5:3)-1e-7)issues.push('contrast '+r.toFixed(2)+': '+id)}
   // Compare annotation/tick/legend siblings, not overlaying text on the quantity it labels.
   if(name==='text'||el.matches('[data-bench-collision]'))boxes.push([id,rect]);
 }
 for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const [a,x]=boxes[i],[b,y]=boxes[j];if(Math.min(x.right,y.right)-Math.max(x.left,y.left)>1&&Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>1)issues.push('overlap: '+a+' / '+b)}
 return {issues:[...new Set(issues)],unknown:[...new Set(unknown)],tested:tested.length,min_ratio:tested.length?Math.min(...tested):null,viewport:vw,target_width:width};
}
