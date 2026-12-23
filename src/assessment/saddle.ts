// Each tick is one tenth of a unit. All criterion comparisons use integer arithmetic.
export const SADDLE_ID = "marimo-saddle";
export type Surface = 0 | 1 | 2;
type Bend = "rises" | "falls";
export type Trial = {version:1;surface:Surface;xTicks:number;yTicks:number;alongX:Bend;alongY:Bend};
const surfaces = [{a:5,b:-5,s:1},{a:-7,b:3,s:-1},{a:0,b:0,s:1}] as const;
function record(v:unknown):v is Record<string,unknown> {
  return !!v && typeof v==="object" && (Object.getPrototypeOf(v)===null || Object.getPrototypeOf(v)===Object.prototype);
}
export function readSurface(v:unknown):Surface {
  if(!record(v)||Object.keys(v).length!==1||!Object.hasOwn(v,"surface")||!(v.surface===0||v.surface===1||v.surface===2)) throw Error("Invalid saddle surface");
  return v.surface;
}
export function validTick(n:unknown):n is number {return typeof n==="number" && Number.isInteger(n) && n>=-20 && n<=20;}
export function validTrial(v:unknown,id:Surface):v is Trial {
  const keys=["version","surface","xTicks","yTicks","alongX","alongY"];
  return record(v) && Object.keys(v).length===keys.length && keys.every(k=>Object.hasOwn(v,k)) &&
    v.version===1 && v.surface===id && validTick(v.xTicks) && validTick(v.yTicks) &&
    (v.alongX==="rises" || v.alongX==="falls") && (v.alongY==="rises" || v.alongY==="falls");
}
export function surfaceLabel(id:Surface):string {return ["x² − x − y² − y","−x² − 1.4x + y² − 0.6y","x² − y²"][id]!;}
export function surfaceHeight(id:Surface,x:number,y:number):number {const {a,b,s}=surfaces[id];return s*(x*x-2*a*x-y*y+2*b*y)/100;}
export function gradeTrial(payload:unknown,v:unknown) {
  const id=readSurface(payload);
  if(!validTrial(v,id)) throw Error("Invalid bounded saddle trial");
  const {a,b,s}=surfaces[id], gx=2*s*(v.xTicks-a), gy=-2*s*(v.yTicks-b);
  const stationary=gx*gx+gy*gy<=4, curvatureMatches=v.alongX===(s>0?"rises":"falls") && v.alongY===(s>0?"falls":"rises");
  return {rubricVersion:1,gradientX:gx/10||0,gradientY:gy/10||0,hessianXX:2*s,hessianYY:-2*s,stationary,curvatureMatches,meetsCriterion:stationary&&curvatureMatches};
}
