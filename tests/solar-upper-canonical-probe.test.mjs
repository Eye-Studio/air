import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarUpperCanonicalProbe as build} from '../tools/helpers/solar-upper-canonical-probe.mjs';
const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
const files=unzipSync(readFileSync(new URL('../docs/evidence/solar-ablation-observed-20261113/gpu.zip',import.meta.url)));
const source=Buffer.from(files['ablation-canonical.wgsl']).toString();
test('probe preserves actual field/root bodies and original optical shadow call',()=>{
  const code=build(source,s,{count:150});
  for(const name of ['intersectGravityBody','intersectGlobalReliefDistance','globalReliefField'])
    assert.equal(s.functionRange(code,name).text,s.functionRange(source,name).text);
  assert.match(code,/intersectGravityBody\(pos \+ up \* SURFACE_RAY_BIAS, sunDir\)/);
  assert.throws(()=>build(source,s,{count:0}));
  assert.throws(()=>build(source.replace('pos + up * SURFACE_RAY_BIAS','pos + up * 1.0'),s,{count:150}));
});
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('canonical-root plus interval-query module validates through Naga',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:build(source,s,{count:150}),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});
