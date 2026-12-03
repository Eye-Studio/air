import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildSceneBodyQueryFixture } from '../tools/scene-body-query-fixture.mjs';

test('GPU fixture retains actual scene/glass functions and independent frozen baseline',async()=>{
  const f=await buildSceneBodyQueryFixture();
  assert.equal(f.baseline,'8ab5dfddf1add54472133d0746cc2d3ee1e5b754');
  assert.equal(f.cases.length,387);
  assert.ok(f.cases.every(row=>row.length===8&&row.every(Number.isFinite)));
  assert.match(f.reference,/let tEarth = intersectGravityBody\(exitRo, exitDir\);/);
  assert.match(f.reference,/fn sampleGroundTexture\(n:vec3f,f:f32\)/);
  assert.match(f.candidate,/fn sampleGroundTexture\(n:vec3f,f:f32,rd:vec3f\)/);
  assert.match(f.candidate,/sampleGroundTexture\(bodyN, photoFootprint, rd\)/);
  assert.match(f.candidate,/let tEarth = behindTrace.bodyDistance;/);
  assert.match(f.candidate,/let tEarth = reflectionTrace.bodyDistance;/);
  assert.match(f.poison,/return SceneTraceResult\(hit, 0\.0\);/);
  assert.notEqual(f.poison,f.candidate);
  assert.ok(f.cases.some(c=>c[0]===.75&&c[1]===1&&c[2]===-1&&c[3]===-1&&!c[4]));
});

test('actual reference/reuse/poison numeric modules validate with Naga, not a GPU result',{
  skip:!process.env.AIR_WGSL_VALIDATOR,
},async()=>{
  const f=await buildSceneBodyQueryFixture();
  for(const name of ['reference','candidate','poison']){
    const r=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:f[name],encoding:'utf8',timeout:30000});
    assert.equal(r.status,0,name+': '+String(r.error||r.stderr||r.stdout));
  }
});
