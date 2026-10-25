import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildLeafLightingFixture } from '../tools/leaf-lighting-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { restoreLeafLightingHistory } from './helpers/leaf-lighting-history.mjs';

for (const kind of ['glass','specular']) {
  test(`${kind} fixture preserves real ABI, poisoned inactive words and a missing-lane witness`, async () => {
    const fixture = await buildLeafLightingFixture(kind);
    assert.equal(fixture.initial.length, fixture.count*fixture.stride/4);
    assert.ok(fixture.initial.includes(0x7fc01234));
    assert.equal(fixture.witnesses.length,fixture.count*fixture.lanes);
    assert.ok(fixture.witnesses.some((v,i)=>v===1&&i%fixture.lanes===fixture.lanes-1));
    assert.ok(fixture.initial.some((v,i)=>v!==fixture.expected[i]));
    const {builder,result}=await loadRayTransport(kind);
    const entry=builder.functionRange(result.files[`${kind}-lighting.wgsl`],`${kind}Main`).text;
    assert.ok(fixture.shader.includes(entry));
    for(const mutation of [entry.replace('gid.z >=','gid.z >'),entry.replace('leafIndex >=','leafIndex >'),entry+entry]) {
      assert.throws(()=>restoreLeafLightingHistory(mutation,kind),/one exact/);
    }
  });
}

const validator=process.env.AIR_WGSL_VALIDATOR;
test('production lane shaders and numeric fixtures pass Naga, not GPU/image proof',{
  skip:!validator||!existsSync(validator),
},async()=>{
  for(const kind of ['glass','specular']) {
    const {manifest,ray}=await loadRayTransport(kind);
    const title=kind[0].toUpperCase()+kind.slice(1);
    const graph=manifest[`build${title}TransportWGSL`](ray,{maxSpheres:32});
    const fixture=await buildLeafLightingFixture(kind);
    for(const code of [graph.files[`${kind}-lighting.wgsl`],graph.files[`${kind}-solar-lighting.wgsl`],fixture.shader]) {
      const r=spawnSync(validator,[],{input:code,encoding:'utf8',timeout:30000,windowsHide:true});
      assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
    }
  }
});
