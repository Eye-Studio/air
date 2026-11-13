import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {spawnSync} from 'node:child_process';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {geographicDomainQueryWgsl as source} from '../shaders/webgpu/geographic-domain-query.mjs';
test('domain predicate has no bindings or approximate trigonometric operations',()=>{
  assert.doesNotMatch(source,/@group|@binding|\b(?:atan|atan2|asin|tan|normalize)\s*\(/);
  assert.match(source,/latitudeSlope.x>latitudeLow.y/);
  assert.match(source,/longitudeSlope.y<longitudeHigh.x/);
  assert.match(source,/!\(z.x>0.0\)/);
});
test('recorded GPU predicate cases reject malformed and boundary inputs',()=>{
  const a=unzipSync(readFileSync(new URL('../docs/evidence/geographic-domain-20261113/gpu.zip',import.meta.url)));
  const cases=JSON.parse(Buffer.from(a['cases.json'])),raw=Buffer.from(a['output.bin']);
  const code=Buffer.from(a['probe.wgsl']).toString();
  assert.ok(code.startsWith(f32IntervalCoreWgsl+source));
  assert.equal(cases.length,10);assert.equal(raw.length,44);
  cases.forEach((c,i)=>assert.equal(raw.readUInt32LE(i*4),c.expected,c.name));
  assert.equal(raw.readUInt32LE(40),0xdeadbeef);
  const result=JSON.parse(Buffer.from(a['result.json']));assert.deepEqual(result.errors,[]);
  assert.equal(result.sourceCoverageCertified,false);assert.equal(result.gpuCertified,false);
  assert.equal(JSON.parse(Buffer.from(a['owner.json'])).passed,true);
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('interval geographic-domain component validates as portable WGSL',{skip:!existsSync(validator)},()=>{
  const code=f32IntervalCoreWgsl+source+`
@group(0) @binding(0) var<storage,read_write> output:array<u32>;
@compute @workgroup_size(1) fn main(){
 output[0]=select(0u,1u,geographicDomainContains(vec2f(-1.0,1.0),vec2f(1.0,2.0),vec2f(10.0,11.0),
   vec2f(0.0),vec2f(1.0),vec2f(-1.0),vec2f(1.0)));
}`;
  const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
