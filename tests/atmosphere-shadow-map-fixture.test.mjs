import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAtmosphereShadowMapFixture as build } from '../tools/helpers/atmosphere-shadow-map-fixture.mjs';

test('runtime physical inputs use the same uniform camera/ray/radius/atmosphere for all graphs',async()=>{
  const f=await build({runtimeInputs:true});
  assert.match(f.source,/@group\(0\) @binding\(1\) var<uniform> qaPhysical/);
  assert.match(f.source,/return qaPhysical.camera.xyz/);
  assert.match(f.source,/return qaPhysical.body.w/);
  assert.match(f.source,/qaReferenceSegment\(rd,qaPhysical.rayDistance.w,false\)/);
  for(const i of f.inputs){assert.equal(i.physicalUniform.byteLength,80);assert.equal(i.physicalUniform[7],6371000);}
  assert.equal(f.metadata.runtimeInputs,true);
  await assert.rejects(build({runtimeInputs:1}),/Explicit/);
});

test('small fixture retains runtime RGB quadrature and compares all three transport pairs', async () => {
  const f=await build();
  assert.equal(f.entryPoint,'qaAtmosphereShadowMapMain');assert.equal(f.metadata.resultBytes,128);
  assert.match(f.source,/struct AtmosphereTransport/);
  assert.match(f.source,/for \(var i = 0; i < 12;/);
  assert.match(f.source,/for \(var i = 0; i < 4;/);
  assert.match(f.source,/transView = transView \* segmentTransmittance/);
  assert.match(f.source,/\* mappedSun.y/);
  for(const name of ['reference.scatter','canonical.scatter','mapped.scatter',
    'reference.transmission','canonical.transmission','mapped.transmission'])assert.ok(f.source.includes(name));
  assert.equal(f.roles.length,6);assert.equal(new Set(f.roles).size,6);
  assert.ok(f.source.length<25000);
});
test('role resources encode exact four-tap half PCF and explicit unknown fallbacks',async()=>{
  const f=await build();
  for(let i=0;i<f.roles.length;i++) {
    const input=f.inputs[i];assert.equal(input.name,f.roles[i]);assert.equal(input.caseUniform.byteLength,16);
    assert.equal(input.shadowFrame.byteLength,144);assert.equal(input.shadowDepths.length,4);
    assert.equal(input.caseUniform[1],i);assert.ok(input.shadowFrame.every(Number.isFinite));
    assert.ok(f.expected[i].transmissionBitExact);
  }
  assert.deepEqual(Array.from(f.inputs[1].shadowDepths),[0,1,0,1]);
  assert.equal(f.expected[1].mappedScatterToReferenceRatio,.5);
  assert.equal(f.expected[2].mappedScatterToReferenceRatio,0);
  assert.ok(f.expected.slice(3).every(e=>e.fallbackEqual));
  assert.equal(f.inputs[3].shadowFrame[32],0);assert.equal(f.inputs[5].shadowFrame[12],4);
  const next=await build();f.inputs[0].shadowFrame.fill(99);
  assert.equal(next.inputs[0].shadowFrame[32],1);
});
test('fixture helper has no dependency on test loaders and records production source identities',async()=>{
  const f=await build();
  assert.equal(Object.keys(f.metadata.sourceHashes).length,8);
  assert.ok(Object.values(f.metadata.sourceHashes).every(h=>/^[a-f0-9]{64}$/.test(h)));
  assert.match(f.metadata.scope,/Not scene caster completeness/);
});
