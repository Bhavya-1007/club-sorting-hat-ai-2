import {createHash,randomUUID} from 'node:crypto';
import {configurationIssues} from './config.js';
const active=new Map();
// Deduplicate only identical in-flight quizzes, without blocking unrelated users.
// The lease expires if a function crashes; normal completion releases it immediately.
const ADMIT="if redis.call('EXISTS',KEYS[1])==1 then return 'duplicate' end redis.call('SET',KEYS[1],ARGV[1],'EX',35) return 'admitted'";
const RELEASE="if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0";
async function redis(env,fetchImpl,command){
 const response=await fetchImpl(env.UPSTASH_REDIS_REST_URL,{method:'POST',headers:{Authorization:`Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`,'Content-Type':'application/json'},signal:AbortSignal.timeout(2000),body:JSON.stringify(command)});
 if(!response.ok)throw new Error('AI admission unavailable');
 const data=await response.json();if(data.error)throw new Error('AI admission unavailable');
 return data.result;
}
export async function admitAI(ip,answers,{env=process.env,fetchImpl=fetch,now=Date.now()}={}){
 if(configurationIssues(env).length)throw new Error('AI configuration unavailable');
 const fingerprint=createHash('sha256').update(ip+'\n'+JSON.stringify(Object.entries(answers).sort())).digest('hex');
 const key=`sorting-hat:inflight:${fingerprint}`,owner=randomUUID();
 let state;
 if(env.UPSTASH_REDIS_REST_URL){
  state=await redis(env,fetchImpl,['EVAL',ADMIT,'1',key,owner]);
  if(!['admitted','duplicate'].includes(state))throw new Error('AI admission unavailable');
 }else{
  for(const [k,lease] of active)if(lease.expires<=now)active.delete(k);
  state=active.has(key)?'duplicate':'admitted';
  if(state==='admitted')active.set(key,{owner,expires:now+35000});
 }
 return state==='admitted'?{state,retryAfterSeconds:0,key,owner}:{state,retryAfterSeconds:3};
}
export async function releaseAI(admission,{env=process.env,fetchImpl=fetch}={}){
 if(admission?.state!=='admitted')return;
 if(env.UPSTASH_REDIS_REST_URL){
  await redis(env,fetchImpl,['EVAL',RELEASE,'1',admission.key,admission.owner]);
 }else if(active.get(admission.key)?.owner===admission.owner)active.delete(admission.key);
}
