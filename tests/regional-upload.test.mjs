import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {assertRegionalReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
const method=source.slice(source.indexOf('      uploadGlobalRelief(packet) {'),source.indexOf('      prepareGlobalRelief('));
test('actual regional direct upload validates before touching scene buffers or temporal history',()=>{
  const events=[],context={window:{EngineReliefSourceCapability:{assertRegionalReliefPacket}},
    mutableRigidResources(){events.push('idle');},
    proPipelines:{reliefSourceCapability:'regional-v1',markReliefPublication(){events.push('history');}},
    sceneBuffers:{uploadGlobalRelief(p){events.push(['upload',p]);}}};
  vm.runInNewContext('this.upload=({'+method+'}).uploadGlobalRelief;',context);
  const packet=new Float32Array(24+602*602);packet.set([1,1,4,2,-100,100,2,0,0,24,602,35,12,.5,10800,0]);
  context.upload(packet);assert.equal(events[1][0],'upload');assert.equal(events[1][1],packet);
  assert.deepEqual(events.map(e=>Array.isArray(e)?e[0]:e),['idle','upload','history']);
  for(const [at,value]of [[0,3],[0,4],[0,2],[15,1],[10,601],[24,NaN]]){
    events.length=0;const bad=packet.slice();bad[at]=value;
    assert.throws(()=>context.upload(bad));assert.deepEqual(events,['idle']);
  }
});
