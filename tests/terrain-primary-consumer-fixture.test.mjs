import test from'node:test';
import assert from'node:assert/strict';
import{existsSync}from'node:fs';
import{spawnSync}from'node:child_process';
import{createTerrainPrimaryConsumerFixture}from'../tools/terrain-primary-consumer-fixture.mjs';
const fixture=await createTerrainPrimaryConsumerFixture();
test('full Trace fixture uses datum-relative camera heights, not local ground clearance',()=>{
  const offset=fixture.fields.indexOf('bodyCenterRadius')*4;
  for(const view of[fixture,fixture.earlierGlobal]){
    const p=view.projectionOptions.camera.position;
    assert.ok(Math.abs(view.uniforms[offset+3]-(Math.hypot(...p)-6371000))<1e-9);
    assert.ok(view.uniforms[offset+3]>300);
    assert.deepEqual(view.uniforms.slice(offset,offset+3),p.map(v=>-v));
  }
  assert.equal(fixture.queryInstrumentation,true);
  assert.match(fixture.candidate,/atomicAdd\(&queryCounts\[0\],1u\)/);
  assert.match(fixture.canonical,/atomicAdd\(&queryCounts\[1\],1u\)/);
  assert.ok(fixture.earlierGlobal.patch.mesh.positions[1]<fixture.patch.mesh.positions[1]-7.99);
  assert.equal(fixture.projectionOptions.far,null);
});
test('both full diagnostic Trace modules validate with query counters and f32 raw body distance',{
  skip:!process.env.AIR_WGSL_VALIDATOR||!existsSync(process.env.AIR_WGSL_VALIDATOR)},()=>{
  for(const source of[fixture.canonical,fixture.candidate]){
    assert.match(source,/var gbufHit3: texture_storage_2d<rgba32float, write>/);
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:source,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.equal(r.status,0,r.stdout+r.stderr);
  }
});
