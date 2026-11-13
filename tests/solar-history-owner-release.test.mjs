import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const start=source.indexOf('      releaseAtmosphereSolarHistoryPass('),end=source.indexOf('      prepareUpscalePresentation()',start);
const method=source.slice(start,end).trim().replace(/,$/,'');
function fixture({encoder=null}={}){
 let finish,fail=false;const events=[],owner={dispose:async()=>{events.push('dispose');}};
 const device={queue:{onSubmittedWorkDone(){events.push('fence');return fail?Promise.reject(Error('fence failed')):new Promise(resolve=>{finish=resolve;});}}};
 const managedSolarOwners=new Set([owner]),retiringSolarOwners=new WeakSet(),pendingSolarRetirements=new Set();
 const make=new Function('device','managedSolarOwners','retiringSolarOwners','pendingSolarRetirements','encoder','solarSubmission',
  `const disposed=false,disposePromise=null,solarRetirements=new WeakMap();return {${method}};`);
 const api=make(device,managedSolarOwners,retiringSolarOwners,pendingSolarRetirements,encoder,{drain:async()=>events.push('drain')});
 return{api,owner,events,managedSolarOwners,retiringSolarOwners,pendingSolarRetirements,finish:()=>finish(),fail:v=>{fail=v;}};
}
test('managed owner retirement waits for fence/drain, deduplicates and removes ownership',async()=>{
 const f=fixture(),job=f.api.releaseAtmosphereSolarHistoryPass(f.owner);
 assert.equal(f.api.releaseAtmosphereSolarHistoryPass(f.owner),job);
 assert.equal(f.retiringSolarOwners.has(f.owner),true);assert.deepEqual(f.events,['fence']);
 f.finish();await job;assert.deepEqual(f.events,['fence','drain','dispose']);
 assert.equal(f.managedSolarOwners.has(f.owner),false);assert.equal(f.pendingSolarRetirements.size,0);
});
test('failed fence retains resources and permits a later retirement retry',async()=>{
 const f=fixture();f.fail(true);await assert.rejects(f.api.releaseAtmosphereSolarHistoryPass(f.owner),/fence failed/);
 assert.equal(f.managedSolarOwners.has(f.owner),true);assert.equal(f.events.includes('dispose'),false);
 f.fail(false);const retry=f.api.releaseAtmosphereSolarHistoryPass(f.owner);f.finish();await retry;
 assert.equal(f.managedSolarOwners.has(f.owner),false);
});
test('active frame and foreign owners cannot initiate retirement',()=>{
 const f=fixture({encoder:{}});assert.throws(()=>f.api.releaseAtmosphereSolarHistoryPass(f.owner),/outside an active frame/);
 assert.throws(()=>fixture().api.releaseAtmosphereSolarHistoryPass({}),/Managed solar owner/);
});
