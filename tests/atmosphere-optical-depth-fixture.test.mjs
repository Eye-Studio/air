import test from'node:test';
import assert from'node:assert/strict';
import{spawnSync}from'node:child_process';
import{buildOpticalDepthFixture}from'../tools/atmosphere-optical-depth-fixture.mjs';
import{buildOpticalDepthAdmissionFixture}from'../tools/optical-depth-admission-fixture.mjs';

test('GPU fixture keeps smooth model separate from geometry and exercises manual R32 interpolation',()=>{
 const f=buildOpticalDepthFixture();
 assert.equal(f.models.length,3);
 assert.equal(f.models[0].queries.length,8192+64+5);
 assert.equal(f.models[1].referenceSamples,16384);
 assert.match(f.consumer,/textureLoad\(odLutTexture/);
 assert.doesNotMatch(f.producer,/intersectGravityBody|globalRelief|FrameUniforms|textureSample/);
 assert.equal(f.producerTransmissionBudget,.0002);
 assert.equal(f.lookupTransmissionBudget,.002);
 assert.ok(f.models.every(x=>x.parameters.radius>0&&x.queries.every(q=>q.length===4&&q.every(Number.isFinite))));
});

test('admission fixture uses canonical shell/height and real fallback with controlled geometry',async()=>{
 const f=await buildOpticalDepthAdmissionFixture();
 assert.equal(f.queries.length,77);
 assert.equal(f.modes.length,10);
 assert.match(f.consumer,/let c = h \* \(2\.0 \* radius \+ h\) \+ dot\(tangent, tangent\);/);
 assert.match(f.consumer,/return c \/ \(dist \+ radius\);/);
 assert.match(f.consumer,/fn probeReference\(/);
 assert.match(f.consumer,/probeBodyCalls = probeBodyCalls \+ 1u/);
 assert.ok(f.queries.some(q=>q.name==='below-ideal-horizon-unblocked'&&!q.lookup));
 if(process.env.AIR_WGSL_VALIDATOR){
  const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:f.consumer,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.error||r.stderr||r.stdout);
 }
});

test('actual standalone numeric consumer validates through Naga', {skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
 const f=buildOpticalDepthFixture();
 for(const[name,source]of Object.entries({producer:f.producer,consumer:f.consumer})){
  const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:source,encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,name+': '+(r.error||r.stderr));
 }
});
