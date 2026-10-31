import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildSolarSurfaceReliefReplay} from '../tools/candidates/solar-surface-relief-replay.mjs';
import {applySolarParentERPSource} from '../tools/candidates/solar-parent-erp.mjs';
import {applySolarComposedERPSource} from '../tools/candidates/solar-composed-erp.mjs';
const {manifest:factory,ray,builder}=await loadRayTransport('specular');
const graph=factory.buildSpecularTransportWGSL(ray,{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,cloudTransport:false});
function packet(){
 const m=graph.manifest.layouts,o=(n,f)=>m[n].members.find(v=>v.name===f).offset;
 const scratch=new Uint8Array(384*3),view=new DataView(scratch.buffer),leaf=o('SpecularCompactPixel','leaf'),hit=leaf+o('SpecularContinuationLeaf','hit');
 for(let i=0;i<3;i++){
  const start=i*384;view.setFloat32(start+o('SpecularCompactPixel','isSpecular'),1,true);
  view.setFloat32(start+o('SpecularCompactPixel','base')+o('SpecularStageBase','applyReflection'),1,true);
  view.setFloat32(start+leaf+o('SpecularContinuationLeaf','useShaded'),1,true);
  view.setFloat32(start+hit+o('Hit','t'),i===0?-1:10,true);
  view.setFloat32(start+hit+o('Hit','normal')+4,1,true);
  view.setFloat32(start+hit+o('Hit','isGravityBody'),i===2?1:0,true);
 }
 return{capturePoint:'after-specularLighting',metadata:{capturePoint:'after-specularLighting',manifest:graph.manifest},
  sections:{scratch,tile:new Uint8Array(new Uint32Array([19,23,3,1]).buffer),
   solar:new TextEncoder().encode(graph.files['specular-solar-lighting.wgsl']),uniforms:new Uint8Array(496),relief:new Uint8Array(64)}};
}
test('retains only authentic shaded gravity records and original byte/pixel ownership',async()=>{
 const p=packet(),r=await buildSolarSurfaceReliefReplay(p);
 assert.equal(r.count,1);assert.deepEqual([...r.pixels],[21,23]);
 assert.deepEqual(r.leaves,p.sections.scratch.slice(768));p.sections.scratch.fill(255);assert.notEqual(r.leaves[0],255);
 assert.match(r.scope,/COMPONENT|component/);assert.match(r.scope,/Excludes sky/);
 assert.match(r.code,/let pos=leaf.ro\+leaf.rd\*leaf.hit.t/);
 assert.match(r.code,/let queryOrigin=pos\+up\*SURFACE_RAY_BIAS/);
 assert.match(r.code,/sunDiff>0.0001&&u.atmosphereParams.z>0.5/);
 assert.doesNotMatch(r.code,/\bfn (?:shadeSolarInternal|getSkyColor|intersectTerrainPatch)\(/);
 const old=builder.functionRange(graph.files['specular-solar-lighting.wgsl'],'intersectGlobalReliefDistance').text;
 assert.equal(builder.functionRange(r.code,'intersectGlobalReliefDistance').text,old);
});
test('rejects wrong capture phase, absent gravity callers, shader guard drift and logging collisions',async()=>{
 await assert.rejects(buildSolarSurfaceReliefReplay({...packet(),capturePoint:'after-specularPrepare'}),/Authentic/);
 const none=packet();none.sections.scratch.fill(0);await assert.rejects(buildSolarSurfaceReliefReplay(none),/No actual/);
 for(const [a,b]of [['if (hit.emission > 0.001)','if (hit.emission > 0.002)'],
  ['fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 { return 0.0; }',
   'fn cloudOpticalDepth(pos: vec3f, dir: vec3f, maxDist: f32) -> f32 { return 1.0; }'],
  ['let od = opticalDepthToSun(pos,','let od = opticalDepthToSun(pos + vec3f(1.0),']]){
  const p=packet(),s=new TextDecoder().decode(p.sections.solar);assert.ok(s.includes(a));
  p.sections.solar=new TextEncoder().encode(s.replace(a,b));await assert.rejects(buildSolarSurfaceReliefReplay(p),/policy drift/);
 }
 const p=packet();p.sections.solar=new TextEncoder().encode(new TextDecoder().decode(p.sections.solar)+'\n// solarSurfaceReplay collision');
 await assert.rejects(buildSolarSurfaceReliefReplay(p),/collision/);
});
test('actual selected buffer-only kernel validates in Naga',{skip:!process.env.AIR_WGSL_VALIDATOR},async()=>{
 for(const caller of ['surface-sun','sky-body']){
 for(const sourceTransform of [undefined,applySolarParentERPSource,applySolarComposedERPSource]){
 const r=await buildSolarSurfaceReliefReplay(packet(),{sourceTransform,caller});
 const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:r.code,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
 }
 }
});
test('comparison candidates cannot change the sampled field/solver or silently retain original source',async()=>{
 await assert.rejects(buildSolarSurfaceReliefReplay(packet(),{sourceTransform:s=>s}),/Unsupported/);
 await assert.rejects(buildSolarSurfaceReliefReplay(packet(),{sourceTransform:s=>s.replace('var t = tEnter;','var t = tExit;')}),/Unsupported/);
 const a=await buildSolarSurfaceReliefReplay(packet(),{sourceTransform:applySolarComposedERPSource});
 const b=await buildSolarSurfaceReliefReplay(packet());
 assert.deepEqual(a.leaves,b.leaves);assert.deepEqual(a.uniforms,b.uniforms);assert.deepEqual(a.relief,b.relief);
 assert.match(a.code,/blendERP/);assert.doesNotMatch(a.code,/abs\(dot\(rd, direction\)\) > 0.05/);
});
test('snapshot precedes helper await; later mutation cannot mix leaf, uniform, relief or manifest generations',async()=>{
 const p=packet(),expected=await buildSolarSurfaceReliefReplay(p);
 const pending=buildSolarSurfaceReliefReplay(p);
 for(const bytes of Object.values(p.sections))bytes.fill(255);
 p.metadata.manifest={};
 const actual=await pending;
 assert.equal(actual.code,expected.code);assert.deepEqual(actual.leaves,expected.leaves);
 assert.deepEqual(actual.uniforms,expected.uniforms);assert.deepEqual(actual.relief,expected.relief);
});
test('sky callers use actual leaf direction with the canonical biased CAMERA origin, not reflected origins',async()=>{
 const r=await buildSolarSurfaceReliefReplay(packet(),{caller:'sky-body'});
 assert.equal(r.count,1);assert.deepEqual([...r.pixels],[19,23]);
 assert.match(r.code,/let queryOrigin=uCamPos\(\)\+localUp\*SURFACE_RAY_BIAS/);
 assert.match(r.code,/let sunDir=leaf.rd/);assert.doesNotMatch(r.code,/let pos=leaf.ro/);
 assert.match(r.scope,/CAMERA-origin/);assert.match(r.scope,/Excludes Sun\/volume/);
 await assert.rejects(buildSolarSurfaceReliefReplay(packet(),{caller:'counterfactual'}),/Unsupported/);
});
