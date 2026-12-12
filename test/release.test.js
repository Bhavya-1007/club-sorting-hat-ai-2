import test from 'node:test';
import assert from 'node:assert/strict';
import {configurationIssues} from '../lib/config.js';
import {admitAI,releaseAI} from '../lib/ai-admission.js';
import {reliableRecommendations} from '../lib/reliable-recommendations.js';
import {recommend} from '../lib/recommendations.js';
import handler from '../api/recommendations.js';
const answers={motivation:['Learn a new skill'],interests:['Engineering & tech']};
const valid={recommendations:[{clubId:'acm',assessment:{interests:3,goals:3,academic:null,community:2,practical:null,financial:null},connections:[{answerId:'interests',factId:'acm:purpose',angle:'learning'}]}]};
const success=()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(valid)}}]})});
test('transient failures have bounded backoff; auth/quota failures do not retry',async()=>{
 let calls=0;const delays=[],signals=[];
 const r=await recommend(answers,{apiKey:'test',sleep:async ms=>delays.push(ms),fetchImpl:async(u,o)=>{signals.push(o.signal);return ++calls===1?{ok:false,status:503}:success();}});
 assert.equal(r.mode,'ai');assert.equal(calls,2);assert.ok(delays[0]>=500&&delays[0]<600);assert.equal(signals[0],signals[1]);
 for(const status of [401,429]){calls=0;const fallback=await reliableRecommendations(answers,{apiKey:'test',fetchImpl:async()=>{calls++;return {ok:false,status};}});assert.equal(calls,1);assert.equal(fallback.mode,'fallback');assert.match(fallback.message,/Non-AI/);assert.ok(fallback.recommendations.length);assert.ok(fallback.recommendations.every(r=>r.club.recommendationEligible!==false&&r.clubId===r.club.id));}
});
test('slow provider returns grounded fallback within its deadline',async()=>{
 const started=Date.now();
 const r=await reliableRecommendations(answers,{apiKey:'test',timeoutMs:25,fetchImpl:async(u,{signal})=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>resolve(success()),1000);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});})});
 assert.equal(r.mode,'fallback');assert.ok(Date.now()-started<700);
});
test('rate limits preserve safe retry timing and authentication failures are distinct',async()=>{
 for(const [header,expected] of [['120',120],['2',2],['invalid',65],[null,65]]){
  const result=await reliableRecommendations(answers,{apiKey:'test',fetchImpl:async()=>({ok:false,status:429,headers:{get:()=>header}})});
  assert.equal(result.mode,'fallback');assert.equal(result.retryAfterSeconds,expected);
  assert.match(result.message,/Groq usage limit reached/);
 }
 const auth=await reliableRecommendations(answers,{apiKey:'test',fetchImpl:async()=>({ok:false,status:401})});
 assert.match(auth.message,/authentication failed/);assert.equal(auth.retryAfterSeconds,null);
 const network=await reliableRecommendations(answers,{apiKey:'test',sleep:async()=>{},fetchImpl:async()=>{throw new TypeError('fetch failed');}});
 assert.match(network.message,/could not connect/);assert.equal(network.retryAfterSeconds,0);
});
test('schema and evidence failures are distinguishable and do not impose a fake cooldown',async()=>{
 const schema=await reliableRecommendations(answers,{apiKey:'test',sleep:async()=>{},fetchImpl:async()=>({ok:false,status:400,json:async()=>({error:{code:'json_validate_failed'}})})});
 assert.equal(schema.failureCode,'provider_schema');assert.equal(schema.retryAfterSeconds,0);
 assert.match(schema.message,/invalid recommendation format/);
 const evidence=await reliableRecommendations(answers,{apiKey:'test',sleep:async()=>{},fetchImpl:async()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify({recommendations:[{...valid.recommendations[0],connections:[{answerId:'interests',factId:'invented'}]}]})}}]})})});
 assert.equal(evidence.failureCode,'response_validation');assert.equal(evidence.retryAfterSeconds,0);
});
test('production environment validation rejects missing, partial and unsafe Redis configuration',()=>{
 assert.ok(configurationIssues({VERCEL:'1'}).some(s=>s.includes('GROQ_API_KEY')));
 for(const env of [{UPSTASH_REDIS_REST_URL:'https://x.upstash.io'},{UPSTASH_REDIS_REST_URL:'http://x.upstash.io',UPSTASH_REDIS_REST_TOKEN:'test'},{AI_DAILY_REQUEST_LIMIT:'NaN'},{AI_MIN_INTERVAL_SECONDS:'0'}])assert.ok(configurationIssues(env).length);
 assert.deepEqual(configurationIssues({VERCEL:'1',GROQ_API_KEY:'test',UPSTASH_REDIS_REST_URL:'https://x.upstash.io',UPSTASH_REDIS_REST_TOKEN:'test'}),[]);
});
test('Redis deduplicates in-flight quizzes without blocking unrelated users',async()=>{
 const keys=new Map();
 const options={env:{VERCEL:'1',GROQ_API_KEY:'test',UPSTASH_REDIS_REST_URL:'https://x.upstash.io',UPSTASH_REDIS_REST_TOKEN:'test'},fetchImpl:async(u,o)=>{
  const command=JSON.parse(o.body);assert.equal(command[0],'EVAL');assert.equal(command[2],'1');
  assert.ok(!o.body.includes('Engineering & tech'));let result;
  if(command[1].includes("redis.call('DEL'")){
   result=keys.get(command[3])===command[4]?1:0;if(result)keys.delete(command[3]);
  }else{result=keys.has(command[3])?'duplicate':'admitted';if(result==='admitted')keys.set(command[3],command[4]);}
  return {ok:true,json:async()=>({result})};
 }};
 const admissions=await Promise.all(Array.from({length:20},()=>admitAI('same-user',answers,options)));
 assert.equal(admissions.filter(a=>a.state==='admitted').length,1);
 assert.equal((await admitAI('different-user',answers,options)).state,'admitted');
 await releaseAI({...admissions[0],owner:'wrong-owner'},options);
 assert.equal((await admitAI('same-user',answers,options)).state,'duplicate');
 await releaseAI(admissions[0],options);
 assert.equal((await admitAI('same-user',answers,options)).state,'admitted');
 await assert.rejects(admitAI('x',answers,{...options,fetchImpl:async()=>({ok:false})}));
});
test('local admission releases completed requests immediately and expires crashed leases',async()=>{
 const options={env:{},now:1000000};
 const first=await admitAI('release-test',answers,options);
 assert.equal(first.state,'admitted');
 assert.equal((await admitAI('other-user',answers,options)).state,'admitted');
 assert.equal((await admitAI('release-test',answers,options)).state,'duplicate');
 await releaseAI(first,options);
 const second=await admitAI('release-test',answers,options);assert.equal(second.state,'admitted');
 await releaseAI(first,options);
 assert.equal((await admitAI('release-test',answers,options)).state,'duplicate');
 assert.equal((await admitAI('release-test',answers,{...options,now:1035000})).state,'admitted');
});
test('endpoint releases a completed or failed AI request so the next quiz can run',async()=>{
 const saved={...process.env},originalFetch=globalThis.fetch;
 let calls=0;
 async function invoke(){let output;const res={setHeader(){},end(v){output=JSON.parse(v);}};await handler({method:'POST',body:{answers},headers:{'content-type':'application/json'},socket:{remoteAddress:'lease-endpoint'}},res);return output;}
 try{
  delete process.env.VERCEL;delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;process.env.GROQ_API_KEY='test';
  globalThis.fetch=async()=>{calls++;return calls===1?{ok:false,status:401}:success();};
  assert.equal((await invoke()).mode,'fallback');
  assert.equal((await invoke()).mode,'ai');
  assert.equal((await invoke()).mode,'ai');assert.equal(calls,3);
 }finally{globalThis.fetch=originalFetch;for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);}
});
test('missing production controls never call Groq; local forged IP headers cannot evade limits',async()=>{
 const saved={...process.env};
 async function invoke(headers={},ip='release-config'){let output;const res={setHeader(){},end(v){output=JSON.parse(v);}};await handler({method:'POST',body:{answers},headers:{'content-type':'application/json',...headers},socket:{remoteAddress:ip}},res);return {status:res.statusCode,...output};}
 try{
  process.env.VERCEL='1';process.env.GROQ_API_KEY='test';delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;
  const r=await invoke();assert.equal(r.mode,'fallback');assert.match(r.message,/not configured/);
  delete process.env.VERCEL;delete process.env.GROQ_API_KEY;
  for(let i=0;i<10;i++)assert.equal((await invoke({'x-forwarded-for':String(i),'x-vercel-forwarded-for':String(i)},'release-spoof')).status,200);
  assert.equal((await invoke({'x-forwarded-for':'new-ip'},'release-spoof')).status,429);
 }finally{for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);}
});
