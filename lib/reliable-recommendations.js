import {catalog,retrieveCandidates,fallbackRecommendations,recommend} from './recommendations.js';
export function deterministicResult(answers,reason='Groq is temporarily unavailable',clubs=catalog){
 return {mode:'fallback',message:`Non-AI matching: ${reason}. These results use verified catalog interests and goals, not AI.`,scoreNote:'Deterministic compatibility estimates, not probabilities or AI assessments. Unknown costs, requirements and schedules are not assumed to fit.',recommendations:fallbackRecommendations(retrieveCandidates(clubs,answers),answers)};
}
export async function reliableRecommendations(answers,options={}){
 try{return await recommend(answers,options);}catch(error){
  let reason='the AI response could not be verified; please retry AI';
  let retryAfterSeconds=0,failureCode='response_validation';
  if(error.status===429){failureCode='rate_limit';retryAfterSeconds=Math.max(1,error.retryAfterSeconds||65);reason=`Groq usage limit reached; retry AI in ${retryAfterSeconds} seconds`;}
  else if(error.status===502){failureCode='authentication';reason='Groq authentication failed; the server API key or model access needs attention';retryAfterSeconds=null;}
  else if(['AbortError','TimeoutError'].includes(error.name)){failureCode='timeout';reason='Groq took too long to respond; please retry AI';}
  else if(error.cause?.code==='ENOTFOUND'||error.message==='fetch failed'){failureCode='network';reason='the server could not connect to Groq; check its network connection and retry AI';}
  else if(error.code==='provider_schema'){failureCode=error.code;reason='Groq returned an invalid recommendation format; please retry AI';}
  else if(error.code==='provider_request'){failureCode=error.code;reason='Groq rejected the AI request; the server configuration needs attention';retryAfterSeconds=null;}
  else if(error.code==='provider_unavailable'){failureCode=error.code;reason='Groq is temporarily unavailable; please retry AI';retryAfterSeconds=5;}
  // Log only a fixed classification, never quiz answers, secrets, or provider content.
  console.warn('AI recommendation failed:',failureCode);
  return {...deterministicResult(answers,reason,options.clubs||catalog),failureCode,retryAfterSeconds,autoRetry:error.status===429&&retryAfterSeconds<=120};
 }
}
