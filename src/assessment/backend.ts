import type {PluginBackendContext} from "learnharness-plugin-api";
import type {TSchema} from "typebox";
import {SADDLE_ID,gradeTrial,readSurface,validTrial} from "./saddle.ts";
const object=(properties:Record<string,unknown>)=>({type:"object",properties,required:Object.keys(properties),additionalProperties:false}) as unknown as TSchema;
const surface={type:"integer",enum:[0,1,2]}, tick={type:"integer",minimum:-20,maximum:20}, bend={type:"string",enum:["rises","falls"]};
export function registerSaddleQuestion(ctx:PluginBackendContext):()=>void {
  return ctx.registerQuestionType({
    id:SADDLE_ID,label:"Saddle-point trial",contractVersion:1,showThinking:true,
    questionSchema:object({surface}),
    answerSchema:object({version:{type:"integer",const:1},surface,xTicks:tick,yTicks:tick,alongX:bend,alongY:bend}),
    teach:{toolName:"marimo_saddle_question",description:"Ask the learner to locate and classify a saddle on one fixed quadratic surface (0, 1, or 2). The editor supplies the formula."},
    validateAnswer:({input,answer})=>validTrial(answer,readSurface(input.payload))?undefined:["Choose a trial on this question's surface."],
    gradeAnswer:({input,answer,signal})=>{signal.throwIfAborted();return gradeTrial(input.payload,answer);},
  });
}
