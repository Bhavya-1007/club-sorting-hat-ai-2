import {catalog,retrieveCandidates,fallbackRecommendations,recommend} from './recommendations.js';
export function deterministicResult(answers,reason='Groq is temporarily unavailable',clubs=catalog){
 return {mode:'fallback',message:`Non-AI matching: ${reason}. These results use verified catalog interests and goals, not AI.`,scoreNote:'Deterministic compatibility estimates, not probabilities or AI assessments. Unknown costs, requirements and schedules are not assumed to fit.',recommendations:fallbackRecommendations(retrieveCandidates(clubs,answers),answers)};
}
export async function reliableRecommendations(answers,options={}){
 try{return await recommend(answers,options);}catch(error){
  let reason='Groq is temporarily unavailable or its response could not be verified';
  let retryAfterSeconds=65;
  if(error.status===429){retryAfterSeconds=Math.max(1,error.retryAfterSeconds||65);reason=`Groq usage limit reached; retry AI in ${retryAfterSeconds} seconds`;}
  else if(error.status===502){reason='Groq authentication failed; the server API key or model access needs attention';retryAfterSeconds=null;}
  else if(['AbortError','TimeoutError'].includes(error.name))reason='Groq took too long to respond; please retry AI';
  else if(error.cause?.code==='ENOTFOUND'||error.message==='fetch failed')reason='the server could not connect to Groq; check its network connection and retry AI';
  return {...deterministicResult(answers,reason,options.clubs||catalog),retryAfterSeconds,autoRetry:error.status===429&&retryAfterSeconds<=120};
 }
}
