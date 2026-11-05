import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { retireRasterPair, withRasterBitmap } from './helpers/character-raster-pair-retirement.mjs';
test('bitmap closes on both successful copy and any thrown value',()=>{
  let closed=0;const bitmap={close(){closed++;}};
  assert.equal(withRasterBitmap(bitmap,()=>42),42);assert.equal(closed,1);
  for(const failure of [Error('copy'),null,undefined,0]) {
    let caught=false;try{withRasterBitmap(bitmap,()=>{throw failure;});}catch(error){caught=true;assert.equal(error,failure);}
    assert.equal(caught,true);
  }
  assert.equal(closed,5);
});
test('runner distinguishes a caught falsy failure from no primary error',()=>{
  const source=readFileSync(new URL('./character-raster-pair-gpu.mjs',import.meta.url),'utf8');
  assert.match(source,/catch\(error\) \{ caughtFailure=true; throw error;/);
  assert.match(source,/if\(!caughtFailure\) throw error;/);
});
test('CPU encoder has no skin token to abort; every owner and resource is drained', async () => {
  const events=[];
  await retireRasterPair({encoder:{},activeSkin:false,owner:{abort(){assert.fail('No skin publication');},dispose(){events.push('owner');}},
    cpu:{dispose(){events.push('cpu');}},gpu:{dispose(){events.push('gpu');}},
    resources:[{destroy(){events.push('resource');}}],device:{queue:{onSubmittedWorkDone:async()=>events.push('fence')},destroy(){events.push('device');}}});
  assert.deepEqual(events,['fence','cpu','gpu','owner','resource','device']);
});
test('abort/disposal failures cannot skip remaining cleanup or device destruction', async () => {
  const events=[];
  await assert.rejects(retireRasterPair({encoder:{},activeSkin:true,owner:{abort(){events.push('abort');throw Error('abort');},dispose(){events.push('owner');throw Error('dispose');}},
    cpu:{dispose(){events.push('cpu');throw Error('cpu');}},gpu:{dispose(){events.push('gpu');}},
    resources:[{destroy(){events.push('resource1');throw Error('resource');}},{destroy(){events.push('resource2');}}],
    device:{queue:{onSubmittedWorkDone:async()=>events.push('fence')},destroy(){events.push('device');}}}),AggregateError);
  assert.deepEqual(events,['abort','fence','cpu','gpu','owner','resource1','resource2','device']);
});
