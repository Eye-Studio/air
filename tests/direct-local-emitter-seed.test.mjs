import test from 'node:test';
import assert from 'node:assert/strict';
import {seedDirectLocalEmitterRecords} from '../tools/helpers/direct-local-emitter-seed.mjs';
import {decodeHalf} from '../tools/helpers/half-float.mjs';

const manifest={entryPoint:'directMain',primaryWater:false,bytesPerPixel:16,layouts:{DirectCompactPixel:{stride:16,
  members:[{name:'color',offset:0},{name:'solarVisibility',offset:12}]}}};
test('direct seed preserves16B ABI and produces exact typed G-buffer controls',()=>{
  const seed=seedDirectLocalEmitterRecords(manifest);
  assert.equal(seed.data.byteLength,1024);assert.equal(seed.stride,16);assert.equal(seed.leafCapacity,1);
  assert.deepEqual(seed.gbuffer.map(g=>g.format),['rgba32float','rgba16float','rgba16float','rgba16float']);
  for(let i=0;i<64;i++){
    assert.equal(seed.data[i*4+3],.375+i/256);
    const k=i%16,active=![2,7,8,11].includes(k);assert.equal(seed.activeLeaves[i],active?1:0);
    assert.equal(seed.gbuffer[0].data[i*4+3],[2,7].includes(k)?-1:4);
    assert.equal(decodeHalf(seed.gbuffer[2].data[i*4+2]),[8,11].includes(k)?4:k===5?2:k===6?1:0);
  }
  assert.deepEqual(Array.from(seed.gbuffer[1].data.slice(0,3),decodeHalf),[.25,.5,.75]);
  assert.throws(()=>seedDirectLocalEmitterRecords({...manifest,primaryWater:true}));
  assert.throws(()=>seedDirectLocalEmitterRecords({...manifest,bytesPerPixel:816}));
});
