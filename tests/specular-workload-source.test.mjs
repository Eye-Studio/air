import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { buildSpecularWorkloadFixture } from '../tools/specular-workload-fixture.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const scope={window:{}};
vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-specular-workload.js',import.meta.url),'utf8'),scope);
const api=scope.window.EngineSpecularWorkload;
test('kernel is read-only, dry compact only, retains production structs and all categories',async()=>{
 const {manifest,ray,builder}=await loadRayTransport('specular');
 const graph=manifest.buildSpecularTransportWGSL(ray,{primaryWater:false,maxSpheres:32});
 const original=JSON.stringify(graph),source=api.buildSource(graph);
 assert.equal(JSON.stringify(graph),original);
 assert.match(source,/var<storage,read> records/);assert.doesNotMatch(source,/records\[[^\]]+\][^;\n]*=/);
 for(const name of ['Hit','SpecularStageBase','SpecularContinuationLeaf','SpecularCompactPixel'])
  assert.equal(source.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))[0],graph.files['specular-prepare.wgsl'].match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))[0]);
 assert.ok(source.indexOf('base.applyReflection')<source.indexOf('let hit=records[i].leaf.hit'));
 assert.equal(api.names.length,24);
 for(const bad of [null,{},manifest.buildSpecularTransportWGSL(ray,{primaryWater:true,maxSpheres:32})])assert.throws(()=>api.buildSource(bad));
 assert.ok(builder.functionRange(source,'workloadMain').text.includes('i>=tile.extent.x*tile.extent.y'));
});
test('fixture covers partial scratch reuse, poisoned inactive leaves and all real caller categories',async()=>{
 const f=await buildSpecularWorkloadFixture();assert.equal(f.stride,384);assert.equal(f.expected.pixels,65);
 assert.equal(f.tiles.length,3);assert.equal(f.tiles[2].width,3);
 for(const name of api.names)if(name!=='invalid')assert.ok(f.expected[name]>0,name);
 const result=api.decode(Uint32Array.from(api.names.map(name=>f.expected[name])),65);assert.equal(result.applied,f.expected.applied);
 assert.throws(()=>api.decode(new Uint32Array(24),65),/coverage/);
});
const validator=process.env.AIR_WGSL_VALIDATOR;
test('actual tiny counter kernel passes Naga, not scene/cost acceptance',{skip:!validator||!existsSync(validator)},async()=>{
 const f=await buildSpecularWorkloadFixture();const p=spawnSync(validator,[],{input:f.source,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.ifError(p.error);assert.equal(p.status,0,p.stdout+p.stderr);
});
