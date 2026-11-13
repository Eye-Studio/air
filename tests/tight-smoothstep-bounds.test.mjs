import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {pointGridBoundsWgsl} from '../shaders/webgpu/point-grid-bounds.mjs';
import {pointMaskBoundsWgsl} from '../shaders/webgpu/point-mask-bounds.mjs';
import {tightSmoothstepBoundsWgsl,buildTightSmoothstepBounds} from '../shaders/webgpu/tight-smoothstep-bounds.mjs';
test('tight builder replaces only both existing weight polynomials and rejects drift',async()=>{
 const h=await loadRayTransport('direct'),range=h.window.EngineWgslModuleSelector.functionRange;
 const source=pointGridBoundsWgsl+pointMaskBoundsWgsl,code=buildTightSmoothstepBounds(source,range);
 for(const name of ['airIvPointAxisWeight','airPointActorMaskBounds'])assert.match(range(code,name).text,/return airIvSmoothstepTight\(t\);/);
 assert.equal(range(source,'airIvActorLength').text,range(code,'airIvActorLength').text);
 assert.throws(()=>buildTightSmoothstepBounds(code,range));
 assert.throws(()=>buildTightSmoothstepBounds(source.replace('airIvPoint(3.0)','airIvPoint(4.0)'),range));
});
test('GPU evidence retains all scalar samples and tighter raw intervals',()=>{
 const a=unzipSync(readFileSync(new URL('../docs/evidence/tight-smoothstep-gpu-20261114/gpu.zip',import.meta.url)));
 assert.ok(Buffer.from(a['shader.wgsl']).toString().startsWith(f32IntervalCoreWgsl+tightSmoothstepBoundsWgsl));
 const raw=Buffer.from(a['output.bin']);assert.equal(raw.length,1002*32);let tighter=0;
 for(let i=0;i<1001;i++){
  const o=i*32,lo=raw.readFloatLE(o),hi=raw.readFloatLE(o+4),oldLo=raw.readFloatLE(o+8),oldHi=raw.readFloatLE(o+12);
  assert.ok(Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi&&lo>=oldLo&&hi<=oldHi);
  if(hi-lo<oldHi-oldLo)tighter++;
  for(const k of [16,20,24]){const value=raw.readFloatLE(o+k);assert.ok(value>=lo&&value<=hi);}
  assert.equal(raw.readFloatLE(o+28),1);
 }
 assert.equal(tighter,931);assert.deepEqual(raw.subarray(1001*32),Buffer.alloc(32,0xde));
 const report=JSON.parse(Buffer.from(a['result.json']));assert.deepEqual(report.errors,[]);assert.equal(report.samples,3003);
 assert.equal(report.gpuCertified,false);assert.equal(JSON.parse(Buffer.from(a['owner.json'])).passed,true);
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('tight polynomial component validates through Naga',{skip:!existsSync(validator)},()=>{
 const code=f32IntervalCoreWgsl+tightSmoothstepBoundsWgsl+`
@group(0) @binding(0) var<storage,read_write> result:array<vec2f>;
@compute @workgroup_size(1) fn main(){result[0]=airIvSmoothstepTight(vec2f(0.0,1.0));}`;
 const r=spawnSync(validator,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
