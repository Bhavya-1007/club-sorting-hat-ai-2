import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {catalog,questions,validateAnswers,studentProfile,retrieveCandidates,fallbackRecommendations,compatibilityScore,validateModelResult} from '../lib/recommendations.js';
import {budgetWarning,preferenceWarnings,modelFacts} from '../lib/club-details.js';
import {normalizeRecord,mergeCatalog} from '../lib/import-catalog.js';
const answers={motivation:['Give back / community service'],interests:['THON'],budget:'Free only'};
test('nine questions retain revised positions; THON and optional budgets validate',()=>{
 assert.equal(questions.length,9);assert.equal(questions[3].max,undefined);assert.ok(questions[3].options.includes('THON'));
 assert.equal(questions[8].id,'budget');assert.equal(questions[8].required,false);
 assert.deepEqual(questions.filter((q,i)=>i!==3&&i!==8).map(q=>q.id),['motivation','college','majorRelated','hours','freeDays','size','joiningProcess']);
 for(const budget of questions[8].options)assert.equal(validateAnswers({answers:{...answers,budget}}).budget,budget);
 assert.throws(()=>validateAnswers({answers:{...answers,budget:'Cheap'}}));
 assert.throws(()=>validateAnswers({answers:{...answers,contact:['Email']}}));
 assert.equal(studentProfile(answers).responses.find(q=>q.id==='budget').value,'Free only');
});
test('THON-only retrieval and fallback require actual THON evidence',()=>{
 const candidates=retrieveCandidates(catalog,answers);assert.equal(candidates.length,2);
 assert.ok(candidates.every(c=>c.verifiedDetails.thon.value===true));
 assert.ok(fallbackRecommendations(candidates,answers).every(r=>r.club.verifiedDetails.thon.value===true));
});
test('budgets distinguish unknown, zero, affordable and over-budget dues',()=>{
 const known=catalog.find(c=>c.id==='powerlifting');
 assert.match(budgetWarning(known,answers),/\$60.*\$0.*Spring/);
 assert.equal(budgetWarning(known,{budget:'$51–$100'}),null);
 assert.equal(budgetWarning(known,{budget:'No preference'}),null);
 assert.equal(budgetWarning(catalog[0],answers),null);
 const free=structuredClone(known);free.verifiedDetails.costs.value.semesterUsd=0;
 assert.equal(budgetWarning(free,answers),null);
 const assessment={interests:4,goals:4,academic:null,community:4,practical:null,financial:0};
 assert.ok(compatibilityScore(assessment,known,answers)<=55);
 assert.throws(()=>compatibilityScore(assessment,catalog[0],answers));
});
test('verified constraints warn without inferring missing requirements',()=>{
 const fixture=structuredClone(catalog[0]);fixture.verifiedDetails.joining={value:'interview'};
 assert.equal(preferenceWarnings(fixture,{joiningProcess:'Anyone can join'}).length,1);
 assert.equal(preferenceWarnings(catalog[0],{joiningProcess:'Anyone can join'}).length,0);
});

test('joining preference replaces vibe and experience and requires joining evidence',()=>{
 const question=questions[7];
 assert.equal(question.id,'joiningProcess');
 assert.deepEqual(question.options,['Application/Interview process','Anyone can join','No preference']);
 for(const joiningProcess of question.options)assert.equal(validateAnswers({answers:{...answers,joiningProcess}}).joiningProcess,joiningProcess);
 for(const removed of ['vibe','experience'])assert.throws(()=>validateAnswers({answers:{...answers,[removed]:1}}));
 assert.throws(()=>validateAnswers({answers:{...answers,joiningProcess:'Invented'}}));
 const club=catalog.find(c=>c.id==='glee');
 const profile={motivation:['Explore a hobby'],interests:['Arts & music'],joiningProcess:'Anyone can join'};
 assert.equal(preferenceWarnings(club,profile).length,1);
 assert.equal(preferenceWarnings(club,{...profile,joiningProcess:'No preference'}).length,0);
 assert.equal(preferenceWarnings({...club,verifiedDetails:{joining:{value:'registration'}}},profile).length,0);
 assert.equal(preferenceWarnings({...club,verifiedDetails:{}},profile).length,0);
 const result={clubId:club.id,assessment:{interests:3,goals:3,academic:null,community:null,practical:1,financial:null},connections:[{answerId:'joiningProcess',factId:club.facts[0].id,angle:'exploration'}]};
 assert.throws(()=>validateModelResult({recommendations:[result]},[club],profile));
 result.connections[0].factId=modelFacts(club).find(f=>f.field==='joining').id;
 assert.match(validateModelResult({recommendations:[result]},[club],profile)[0].influencedBy[0],/Preferred joining process: Anyone can join/);
});
test('all production detail fields have provenance and imports preserve them',()=>{
 for(const c of catalog)assert.deepEqual(normalizeRecord(c,questions).verifiedDetails,c.verifiedDetails);
 const known=catalog.find(c=>c.id==='powerlifting');const legacy={...known};delete legacy.verifiedDetails;
 assert.deepEqual(mergeCatalog([known],[legacy],questions).clubs[0].verifiedDetails,known.verifiedDetails);
 assert.throws(()=>normalizeRecord({...catalog[0],interestTags:['THON']},questions));
 assert.throws(()=>normalizeRecord({...known,verifiedDetails:{costs:{...known.verifiedDetails.costs,source:'https://unverified.example/'}}},questions));
});
test('model cannot claim a budget or schedule fit from an organization purpose',()=>{
 const club=catalog.find(c=>c.id==='powerlifting');const assessment={interests:3,goals:2,academic:null,community:null,practical:null,financial:0};
 const result={clubId:club.id,assessment,connections:[{answerId:'budget',factId:club.facts[0].id,angle:'exploration'}]};
 assert.throws(()=>validateModelResult({recommendations:[result]},[club],answers));
 result.connections[0].factId=modelFacts(club).find(f=>f.field==='costs').id;
 assert.equal(validateModelResult({recommendations:[result]},[club],answers)[0].warnings.length,1);
});
