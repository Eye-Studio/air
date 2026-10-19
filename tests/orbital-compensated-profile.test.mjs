import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildCompensatedProfileFixture as build,compensatedProfileCases} from '../tools/orbital-compensated-profile-fixture.mjs';
import {orbitalCompensatedProfileWGSL as source} from '../shaders/webgpu/orbital-compensated-profile.mjs';

test('compensated profile has no resources, origin shifts or transport policy',()=>{
  assert.doesNotMatch(source,/@group|texture|var<storage|pendingFlux|launchError|Queue/);
  assert.doesNotMatch(source,/fma\(/);
  assert.match(source,/bitcast<i32>\(low-\(pm<<shift\)\)/);
  assert.match(source,/orbitalDSDiv\(numerator,orbitalDSAdd\(rho,m\)\)/);
  assert.match(source,/residual=orbitalDSAdd\(profile,vec2f\(-radius,0.0\)\)/);
});
test('independent binary64 profile witness covers cancellation, Earth scale, signs and unsupported domain',()=>{
  const c=compensatedProfileCases();assert.ok(c.length>400);
  assert.ok(c.some(x=>x.major===1e8));assert.ok(c.some(x=>x.p[2]===-4096));
  assert.ok(c.some(x=>x.residual>0));assert.ok(c.some(x=>x.residual<0));
  assert.equal(c.filter(x=>!x.supported&&!x.action).length,4);
  assert.equal(c.filter(x=>x.action).length,4);
  for(const x of c)assert.ok(x.p.every(Number.isFinite)&&Number.isFinite(x.residual));
  assert.deepEqual([build({batch:0}),build({batch:1})].flatMap(f=>f.names),c.map(x=>x.name));
});
test('ordinary-profile negative changes candidate only, not input, oracle or new fixed bound',()=>{
  const a=build(),b=build({negative:true});
  assert.deepEqual(a.inputs,b.inputs);assert.deepEqual(a.expected,b.expected);assert.deepEqual(a.names,b.names);
  assert.match(b.shader,/h=vec4f\(q.x,length\(q\)-c.params.x,1.0,0.0\)/);
  assert.ok(a.shader.includes(source));assert.equal(a.sourceSha256,b.sourceSha256);
});
const validator=fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe',import.meta.url));
test('complete compensated/negative kernels validate with Naga, not GPU arithmetic acceptance',
  {skip:existsSync(validator)?false:'Local Naga executable unavailable'},()=>{
    for(const negative of [false,true]){
      const r=spawnSync(validator,[],{input:build({negative}).shader,encoding:'utf8',timeout:30000});
      assert.equal(r.status,0,r.stdout+r.stderr);
    }
  });
