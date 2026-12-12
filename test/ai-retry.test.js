import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const retryCode=app.slice(app.indexOf('let aiRetryTimer;'),app.indexOf('async function finishQuiz('));
function harness(){
 let now=0,tick,calls=0;
 const button={};
 const context={requestVersion:1,$:()=>button,Date:{now:()=>now},setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>{tick=null;},finishQuiz:automatic=>{assert.equal(automatic,true);calls++;}};
 runInNewContext(retryCode,context);
 return {context,button,show:payload=>context.updateAIRetry(payload),advance:seconds=>{now+=seconds*1000;tick?.();},get calls(){return calls;}};
}
test('busy results retry automatically after the cooldown, at most twice',()=>{
 const h=harness(),payload={mode:'fallback',retryAfterSeconds:15,autoRetry:true};
 h.show(payload);assert.match(h.button.textContent,/automatically in 15s/);
 h.advance(14);assert.equal(h.calls,0);h.advance(1);assert.equal(h.calls,1);
 h.show(payload);h.advance(15);assert.equal(h.calls,2);
 h.show(payload);h.advance(15);assert.equal(h.calls,2);assert.equal(h.button.disabled,false);
});
test('leaving results cancels automatic retry; AI success hides the retry control',()=>{
 const h=harness();h.show({mode:'fallback',retryAfterSeconds:15,autoRetry:true});
 h.context.requestVersion++;h.advance(15);assert.equal(h.calls,0);assert.equal(h.button.disabled,false);
 h.show({mode:'ai'});assert.equal(h.button.hidden,true);
});
test('other failures require manual retry',()=>{
 const h=harness();h.show({mode:'fallback',retryAfterSeconds:65});h.advance(65);
 assert.equal(h.calls,0);assert.equal(h.button.disabled,false);
});
