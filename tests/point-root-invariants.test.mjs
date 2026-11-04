import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {applyPointRootInvariants} from '../tools/point-root-invariants-source.mjs';

const loader=await loadRayTransport('specular');
const range=loader.window.EngineWgslModuleSelector.functionRange;
const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:false,
  lineLighting:false,cloudTransport:false,reliefSourceCapability:'single-point-v3',
  reliefDirectionalBounds:true,solarParentDirectionalBounds:true,pointSampleFusion:true};
const source=loader.manifest.buildSpecularTransportWGSL(loader.ray,params).files['specular-expand.wgsl'];

test('research scalar context is root-local and lazy, preserves all field/normal/directional/source arithmetic',()=>{
 const candidate=applyPointRootInvariants(source,range);
 assert.match(candidate,/var pointRootInvariant = vec4f\(rdLen,0.0,0.0,0.0\)/);
 assert.match(candidate,/if \(\(\*pointRootInvariant\)\.y == 0.0\)/);
 assert.equal((candidate.match(/&pointRootInvariant\)/g)||[]).length,2);
 for(const name of ['pointFusionField','globalReliefField','globalReliefNormal','pointFusionDistance',
  'pointHeightCoordinate','pointHeightSample','parentERPDirectionalTrace']) {
  const original=range(source,name),next=range(candidate,name);
  assert.equal(next?.text,original?.text,name);
 }
 assert.doesNotMatch(candidate,/var<private>.*pointRootInvariant/);
 assert.equal((candidate.match(/struct PointHeightFrame/g)||[]).length,1);
 for(const constant of ['const GLOBAL_RELIEF_MAX_STEPS: i32 = 192;','const GLOBAL_RELIEF_OVERRELAX: f32 = 1.5;'])
  assert.equal(candidate.includes(constant),true);
 const local=range(candidate,'pointFusionLocalTrace').text;
 assert.equal((local.match(/cos\(abs\(atan2\(frame.projection/g)||[]).length,1);
 assert.match(local,/let latitude = atan2\(frame.projection.x, frame.projection.y\) \+ \(coordinate.y - frame.grid.y\) \/ frame.grid.w/);
 assert.match(local,/for \(var y = 0u; y < 4u; y\+\+\)/);
 assert.throws(()=>applyPointRootInvariants(candidate,range),/Fresh fused/);
 const root=range(source,'intersectGlobalReliefDistance').text;
 assert.throws(()=>applyPointRootInvariants(source.replace(root,root.replace('let rdLen = length(rd);','let rdLen = 1.0;')),range),/policy drift/);
 assert.throws(()=>applyPointRootInvariants(source.replace('// singlePointReliefSource:v3-parent1-no-camera','// unknown'),range),/Fresh fused/);
});

const html=readFileSync(new URL('./point-root-invariants-gpu.html',import.meta.url),'utf8');
const pure=html.slice(html.indexOf('// BEGIN PURE HELPERS'),html.indexOf('// END PURE HELPERS'));
const helpers=vm.runInNewContext(pure+';({rootProbeRows,rootProbeSchedule,rootProbeMedian})',{Float32Array});

test('every separately poisoned timed dispatch checks complete identity and all geometry bits',()=>{
 const words=new Uint32Array(8);new Float32Array(words.buffer).set([12,.01,.5,20]);words.set([0,837891,0,9],4);
 const reference=words.slice();
 assert.equal(helpers.rootProbeRows(words,null,0,1,837891,true).queries,9);
 const candidate=words.slice();candidate[6]=1;candidate[7]=9|(1<<16);
 assert.equal(helpers.rootProbeRows(candidate,reference,1,1,837891,true).initializations,1);
 for(const slot of [0,1,2,3,4,5,6]){
  const bad=candidate.slice();bad[slot]^=1;
  assert.throws(()=>helpers.rootProbeRows(bad,reference,1,1,837891,true),/mismatch|completion/);
 }
 const poison=new Uint32Array(8).fill(0x7fc00000);
 assert.throws(()=>helpers.rootProbeRows(poison,reference,1,1,837891,false),/completion/);
 candidate[7]=9|(2<<16);assert.throws(()=>helpers.rootProbeRows(candidate,reference,1,1,837891,true),/counter range/);
 candidate[7]=0;assert.equal(helpers.rootProbeRows(candidate,reference,1,1,837891,false).rows,1);
 candidate[7]=1;assert.throws(()=>helpers.rootProbeRows(candidate,reference,1,1,837891,false),/contains counters/);
 assert.match(html,/slot\*stride,size\/4/);
 assert.match(html,/checkedDispatches\+\+/);
});

test('paired schedule has four warmups and sixteen alternating AB/BA batches, no zero timing acceptance',()=>{
 const schedule=helpers.rootProbeSchedule();assert.equal(schedule.length,20);
 assert.equal(schedule.filter(s=>s.warmup).length,4);
 assert.equal(schedule.filter(s=>!s.warmup).length,16);
 assert.deepEqual(Array.from(schedule[0].arms),[0,1]);assert.deepEqual(Array.from(schedule[1].arms),[1,0]);
 assert.equal(helpers.rootProbeMedian(Array(16).fill(8)),8);
 assert.throws(()=>helpers.rootProbeMedian(Array(16).fill(0)),/timestamp/);
 assert.throws(()=>helpers.rootProbeMedian(Array(15).fill(8)),/timestamp/);
});
