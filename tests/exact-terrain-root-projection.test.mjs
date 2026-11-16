import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConformingDepthRootWitnessFixture} from '../tools/helpers/conforming-depth-root-witness.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createExactTerrainRootProjection} from '../engine/render/exact-terrain-root-projection.mjs';

const fixture=loadConformingDepthRootWitnessFixture(),host=await loadRayTransport('direct');
const projection=createExactTerrainRootProjection(fixture.source,host.window.EngineWgslModuleSelector);
const original=Float32Array.from({length:124},(_,i)=>fixture.uniform.readFloatLE(i*4));

test('actual source-derived terrain/ray projection includes all25 reads, not whole-frame lighting history',()=>{
  assert.equal(projection.wordCount,124);
  assert.deepEqual(projection.words,[0,1,2,4,5,6,7,10,11,56,57,58,59,72,73,74,76,77,78,80,81,82,89,107,119]);
  assert.equal(projection.pack(original).byteLength,100);
  for(let i=0;i<124;i++){
    const changed=original.slice();changed[i]+=1;
    assert.equal(Buffer.from(projection.pack(changed).buffer).equals(Buffer.from(projection.pack(original).buffer)),
      !projection.words.includes(i),'word '+i);
  }
});

test('bit identity, sample phase and native eye orientation are retained without rounding keys',()=>{
  for(const i of [4,56,89,107,119]){
    const changed=original.slice(),bits=new Uint32Array(changed.buffer);bits[i]^=1;
    assert.notDeepEqual(projection.pack(changed),projection.pack(original));
  }
  const plus=original.slice(),minus=original.slice();plus[4]=0;minus[4]=-0;
  assert.notDeepEqual(projection.pack(plus),projection.pack(minus));
  assert.throws(()=>projection.pack(new Float32Array(128)));
  const bad=original.slice();bad[4]=NaN;assert.throws(()=>projection.pack(bad),/finite/);
  bad[4]=Infinity;assert.throws(()=>projection.pack(bad),/finite/);
  const shared=new Float32Array(new SharedArrayBuffer(496));shared.set(original);
  assert.throws(()=>projection.pack(shared),/Owned/);
});
