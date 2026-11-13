import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {canonicalShellInterval} from '../engine/world/canonical-shell-interval.mjs';
import {canonicalVirtualRayIntervals} from '../engine/world/canonical-virtual-ray-interval.mjs';
const archive=name=>unzipSync(readFileSync(new URL('../docs/evidence/'+name+'/gpu.zip',import.meta.url)));
test('actual GPU bias, direction, shell roots and virtual endpoints replay against interval models',async()=>{
 const a=archive('canonical-ray-bounds-20261114'),original=archive('solar-ablation-observed-20261113');
 const observed=archive('solar-history-observed-view-20261113'),field=Buffer.from(observed['global-relief.bin']);
 const raw=Buffer.from(a['output.bin']),input=Buffer.from(a['input.bin']),uniforms=Buffer.from(a['uniforms.bin']);
 const report=JSON.parse(Buffer.from(a['result.json']));assert.deepEqual(report.errors,[]);assert.equal(report.rows.length,175);
 const h=await loadRayTransport('direct'),s=h.window.EngineWgslModuleSelector;
 const code=Buffer.from(a['probe.wgsl']).toString(),before=Buffer.from(original['ablation-canonical.wgsl']).toString();
 assert.equal(s.functionRange(code,'intersectGravityBodyShellRange').text,s.functionRange(before,'intersectGravityBodyShellRange').text);
 const u=i=>uniforms.readFloatLE(i*4);
 for(let i=0;i<175;i++){
  const o=i*96,v=offset=>[0,1,2].map(k=>raw.readFloatLE(o+offset+k*4));
  assert.deepEqual(raw.subarray(o,o+16),input.subarray(o,o+16));
  for(const offset of [16,48,64,80])assert.equal(raw.readFloatLE(o+offset+12),1);
  const frame={cameraPosition:[u(4),u(5),u(6)],bodyCenter:[u(56),u(57),u(58)],bodyRadius:u(89),cameraHeight:u(59),
   maximumHeight:field.readFloatLE(20),origin:v(16),direction:v(80)};
  const shell=canonicalShellInterval(frame);assert.equal(shell.status,'bounded');assert.deepEqual(shell,report.rows[i].shell);
  for(const [offset,interval]of [[32,shell.entry],[36,shell.exit]]){
   const value=raw.readFloatLE(o+offset);assert.ok(value>=interval.min&&value<=interval.max);
  }
  const volume=canonicalVirtualRayIntervals({...frame,t0:shell.t0,t1:shell.t1});assert.deepEqual(volume,report.rows[i].volume);
  for(const point of [v(48),v(64)])point.forEach((value,k)=>assert.ok(value>=volume[k].min&&value<=volume[k].max));
 }
 assert.deepEqual(raw.subarray(175*96),input.subarray(175*96));
 assert.equal(report.sourceCoverageCertified,false);assert.equal(report.gpuCertified,false);
 assert.equal(JSON.parse(Buffer.from(a['owner.json'])).passed,true);
});
