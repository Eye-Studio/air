import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { buildDirectSkyWavefrontFixture } from '../tools/direct-sky-wavefront-fixture.mjs';
const fixture=await buildDirectSkyWavefrontFixture();
test('fixture retains actual tiled entries/128B record while respecting cloud capability in both references',()=>{
 assert.equal(fixture.banks.length,2);
 for(const bank of fixture.banks){
  assert.equal(bank.baseline.shaders.length,5);assert.equal(bank.candidate.shaders.length,8);
  assert.equal(bank.baseline.stride,16);assert.equal(bank.candidate.stride,128);
  for(const variant of [bank.baseline,bank.candidate])for(const source of variant.shaders){
   assert.match(source,/@group\(0\) @binding\(0\) var<uniform> u: SkyFixtureFrame/);
   assert.match(source,/fn directMain\(/);assert.match(source,/glassTileRecordIndex\(gid\)/);
  }
  const reference=bank.baseline.shaders[0];
  assert.match(reference,bank.cloudTransport?/return vec4f\(\.04,\.03,\.02,\.2\)/:/return vec4f\(0\.0\)/);
  if(!bank.cloudTransport)assert.doesNotMatch(reference,/return vec4f\(\.04,\.03,\.02,\.2\)/);
 }
 assert.match(fixture.scope,/not full terrain or FPS acceptance/);
});
test('numeric gate modules compile in Naga',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
 for(const bank of fixture.banks)for(const variant of [bank.baseline,bank.candidate])for(const source of variant.shaders){
  const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:source,encoding:'utf8',timeout:30000});
  assert.equal(result.status,0,result.error||result.stderr);
 }
});
