import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('    if (lazyPrimaryTransmission) {\n      transmissionObserverJob =');
const end=source.indexOf('\n    function ensureCloudAtmosphere()',start);
assert.ok(start>0&&end>start);const fragment=source.slice(start,end);
async function fixture({failure=false}={}){
  let callback;const calls=[];
  const context={disposed:false,lazyPrimaryTransmission:true,transmissionObserverJob:null,
    transmissionObserver:null,nextTransmissionObservationTime:0,device:{},performance:{now:()=>17},
    console:{error(){}},requestTransmission:reason=>calls.push(['request',reason]),
    proPipelines:{prepareTransmissionObserver:async()=>{if(failure)throw Error('observer failed');return {};},
      observeTransmission:value=>calls.push(['observe',value])},
    window:{EngineTransmissionDemandObserver:{create({onObservation}){callback=onObservation;return {};}}}};
  vm.createContext(context);vm.runInContext(fragment,context);await context.transmissionObserverJob;
  return {context,calls,observe:value=>callback(value)};
}
test('actual RHI forwards valid negative observation to release first-observation admission without requesting Glass',async()=>{
  const f=await fixture();f.observe(false);
  assert.deepEqual(f.calls,[['observe',false]]);assert.equal(f.context.nextTransmissionObservationTime,117);
});
test('positive and failed observers still request original Glass conservatively',async()=>{
  const positive=await fixture();positive.observe(true);
  assert.deepEqual(positive.calls,[['request','primary-view-demand']]);
  assert.deepEqual((await fixture({failure:true})).calls,[['request','observer-error']]);
});
test('late observations and rejected preparation cannot mutate closed scene admission',async()=>{
  const f=await fixture();f.context.disposed=true;f.observe(false);f.observe(true);
  assert.deepEqual(f.calls,[]);assert.equal(f.context.nextTransmissionObservationTime,0);
});
