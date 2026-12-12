// Live diagnostic using reproducible synthetic quizzes; never logs credentials or provider bodies.
import {questions,validateAnswers,recommend,retrieveCandidates,catalog,validateModelResult} from '../lib/recommendations.js';
import {modelFacts,evidenceAnswerAllowed} from '../lib/club-details.js';
const index=Number(process.argv.find(a=>a.startsWith('--case='))?.slice(7)||0);
let seed=12345+index;
const random=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296;};
const answers={};
for(const q of questions){
 if(!q.required&&index%3===1&&random()<0.5)continue;
 answers[q.id]=q.type==='multi'?q.options.filter(()=>random()<0.35):q.options[Math.floor(random()*q.options.length)];
 if(q.required&&Array.isArray(answers[q.id])&&!answers[q.id].length)answers[q.id]=[q.options[0]];
}
const clean=validateAnswers({answers});
const candidates=retrieveCandidates(catalog,clean,12);
console.log('Synthetic case',index,JSON.stringify(clean));
try{
 const result=await recommend(clean,{fetchImpl:async(url,options)=>{
  const response=await fetch(url,options),data=await response.clone().json().catch(()=>({}));
  console.log(JSON.stringify({status:response.status,code:/^[a-z_]+$/.test(data.error?.code||'')?data.error.code:undefined,finish:data.choices?.[0]?.finish_reason,tokens:data.usage?.total_tokens}));
  if(data.error?.failed_generation){
   try{
    const failed=JSON.parse(data.error.failed_generation);
    console.log('Rejected shape:',JSON.stringify({count:failed.recommendations?.length,connections:failed.recommendations?.map(r=>r.connections?.length),assessmentTypes:failed.recommendations?.map(r=>Object.fromEntries(Object.entries(r.assessment||{}).map(([k,v])=>[k,v===null?'null':typeof v])))}));
    console.log('Connection schema metadata:',JSON.stringify(failed.recommendations?.flatMap(r=>r.connections?.map(link=>({keys:Object.keys(link),angle:link.angle,hasAnswerValue:link.answerValue!==undefined})))));
    for(const r of failed.recommendations||[]){const club=candidates.find(c=>c.id===r.clubId);if(!club)continue;for(const link of r.connections||[]){const fact=modelFacts(club).find(f=>f.id===link.factId);if(!fact||clean[link.answerId]===undefined||!evidenceAnswerAllowed(club,link.answerId))console.log('Invalid connection fields:',JSON.stringify({clubId:r.clubId,answerId:link.answerId,factId:link.factId,clubFactExists:!!fact,answerExists:clean[link.answerId]!==undefined}));}}
    try{validateModelResult(failed,candidates,clean);}catch(error){console.log('Rejected validation:',error.message);}
   }catch{console.log('Rejected generation was not parseable JSON');}
  }
  if(data.choices?.[0]?.message?.content){
   try{validateModelResult(JSON.parse(data.choices[0].message.content),candidates,clean);}catch(error){console.log('Validation:',error.message);}
  }
  return response;
 }});
 console.log(JSON.stringify({mode:result.mode,matches:result.recommendations.length}));
}catch(error){console.error(JSON.stringify({error:error.message,status:error.status}));process.exitCode=1;}
