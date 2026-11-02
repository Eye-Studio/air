import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {specializeSinglePointReliefSource} from '../shaders/webgpu/single-point-relief-source.mjs';
import {fuseSinglePointTraceSample} from '../shaders/webgpu/point-sample-fusion.mjs';
import {buildPointFusionSources,analyzePointFusionReport} from '../tools/point-sample-fusion-fixture.mjs';

const loaded=await loadRayTransport('specular'),selector=loaded.window.EngineWgslModuleSelector;
const range=selector.functionRange,intersections=loaded.ray.createRayIntersectionsWGSL();
const shell=intersections.slice(intersections.indexOf('fn intersectGravityBodyShellRange('),intersections.indexOf('// Multipatch atlas'));
const original=`@group(0) @binding(2) var<uniform> settings:vec4f;
fn uGravityBodyRadius()->f32{return 6371000.;} fn uCameraHeight()->f32{return settings.w;}
fn uCamPos()->vec3f{return vec3f(0.);} fn uBodyCenter()->vec3f{return settings.xyz;}
${shell}\n${loaded.ray.createGlobalReliefWGSL()}
struct Query{origin:vec4f,direction:vec4f,interval:vec4f}
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){}`;
const source=specializeSinglePointReliefSource(original,range);

test('point fusion preserves original wrappers and projection math; shares within one TraceSample only',()=>{
  const fused=fuseSinglePointTraceSample(source,range);
  for(const name of ['pointHeightCoordinate','globalReliefPointTraceDistance','globalReliefPointLocalTrace','globalReliefField','intersectGlobalReliefDistance'])
    assert.equal(range(fused,name).text,range(source,name).text,name);
  const caller=range(fused,'globalReliefTraceSample').text;
  assert.equal(caller.split('pointHeightCoordinate(frame, pos)').length,2);
  assert.ok(caller.indexOf('if (broad > 1.0)')<caller.indexOf('let frame ='));
  for(const name of ['pointFusionDistance','pointFusionLocalTrace','pointFusionField'])
    assert.equal(range(fused,name).text.includes('pointHeightCoordinate('),false,name);
  assert.match(caller,/pointFusionLocalTrace\(localDescriptor, pos, rd, abs\(field\) \/ rate \* length\(rd\), frame, coordinate\)/);
  assert.match(range(fused,'pointFusionField').text,/pointHeightSample\(u32\(globalRelief\[d \+ 2u\]\), frame, coordinate\)/);
});
test('point fusion rejects repeated, unknown, cross-schema and drifted source before emitting code',()=>{
  assert.throws(()=>fuseSinglePointTraceSample(original,range),/single-point/);
  assert.throws(()=>fuseSinglePointTraceSample(fuseSinglePointTraceSample(source,range),range),/single-point/);
  for(const mutation of [s=>s.replace('distance, 0.0);','distance, 1.0);'),
    s=>s.replace('var localDescriptor = d;','var localDescriptor = 0u;'),
    s=>s.replace('let field = globalReliefField(pos);','let field = 0.0;')])
    assert.throws(()=>fuseSinglePointTraceSample(mutation(source),range),/drift|boundary/);
});
test('both real component closures validate through Naga',async t=>{
  const exe=process.env.AIR_WGSL_VALIDATE||resolve('native/target/debug/wgsl-validate.exe');
  if(!existsSync(exe)){t.skip('Naga validation host unavailable');return;}
  const sources=await buildPointFusionSources(original);
  for(const [name,code] of Object.entries(sources)){
    const result=spawnSync(exe,[],{input:code,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,name+': '+result.stdout+result.stderr);
  }
});
test('fusion retains the currently published directional parent branch in real production stages',()=>{
  const graph=loaded.manifest.buildSpecularTransportWGSL(loaded.ray,{maxSpheres:32,worldGeometry:true,
    primaryWater:false,globalRelief:true,reliefSourceCapability:'single-point-v3',
    reliefDirectionalBounds:true,lineLighting:false,cloudTransport:false});
  let count=0;
  for(const [name,code] of Object.entries(graph.files)){
    if(!code.includes('fn globalReliefTraceSample('))continue;
    const fused=fuseSinglePointTraceSample(code,range);count++;
    if(name==='specular-expand.wgsl')assert.equal(range(fused,'globalReliefTraceSample').text.split('let localERP = parentERPDirectionalTrace(').length,3);
    const exe=process.env.AIR_WGSL_VALIDATE||resolve('native/target/debug/wgsl-validate.exe');
    if(existsSync(exe)){const result=spawnSync(exe,[],{input:fused,encoding:'utf8',timeout:30000});
      assert.equal(result.status,0,name+': '+result.stdout+result.stderr);}
  }
  assert.equal(count,3);
});
test('component analyzer rejects absent comparison completion rather than accepting prior readback',()=>{
  assert.throws(()=>analyzePointFusionReport({status:'PASS',errors:[],completionRecords:3418,words:[]}),/completion/);
});

test('shared manifest finalizes fusion after source selection and directional graph rewrites',()=>{
  const params={maxSpheres:32,worldGeometry:true,primaryWater:false,globalRelief:true,
    reliefSourceCapability:'single-point-v3',reliefDirectionalBounds:true,
    solarParentDirectionalBounds:true,lineLighting:false,cloudTransport:false};
  const exe=process.env.AIR_WGSL_VALIDATE||resolve('native/target/debug/wgsl-validate.exe');
  for(const role of ['trace','atmosphere','output']){
    const original=loaded.manifest.buildRayPassWGSL(loaded.ray,role,params);
    const candidate=loaded.manifest.buildRayPassWGSL(loaded.ray,role,{...params,pointSampleFusion:true});
    assert.equal(candidate,original.includes('fn globalReliefTraceSample(')?fuseSinglePointTraceSample(original,range):original,role);
    if(existsSync(exe)){const r=spawnSync(exe,[],{input:candidate,encoding:'utf8',timeout:30000});
      assert.equal(r.status,0,role+': '+r.stdout+r.stderr);}
  }
  for(const role of ['Direct','Glass','Specular']){
    const original=loaded.manifest['build'+role+'TransportWGSL'](loaded.ray,params);
    const candidate=loaded.manifest['build'+role+'TransportWGSL'](loaded.ray,{...params,pointSampleFusion:true});
    assert.deepEqual(candidate.manifest,original.manifest);
    for(const [file,code] of Object.entries(original.files)){
      assert.equal(candidate.files[file],code.includes('fn globalReliefTraceSample(')?fuseSinglePointTraceSample(code,range):code,file);
      if(existsSync(exe)){const r=spawnSync(exe,[],{input:candidate.files[file],encoding:'utf8',timeout:30000});
        assert.equal(r.status,0,file+': '+r.stdout+r.stderr);}
    }
  }
  for(const patch of [{reliefSourceCapability:'full'},{primaryWater:true},{cloudTransport:true}])
    assert.throws(()=>loaded.manifest.buildRayPassWGSL(loaded.ray,'trace',{...params,...patch,pointSampleFusion:true}),/clear dry single-point/);
});
function report(){
  const words=Array(3418*8).fill(0);
  for(let n=3;n<words.length;n+=8)words[n]=0x12345678;
  return {status:'PASS',errors:[],completionRecords:3418,words,comparisonWords:words.slice(),
    timing:{batch:8,samples:16,warmup:4,rawMs:[Array(16).fill(8),Array(16).fill(6)],
      medianPerDispatchMs:[1,.75],timestampPeriodNs:1,order:Array.from({length:16},(_,n)=>[n%2,1-n%2])}};
}
test('component analyzer keeps word identity, finite data and timing as separate gates',()=>{
  assert.equal(analyzePointFusionReport(report()).numericPass,true);
  const changed=report();changed.comparisonWords[0]=1;
  assert.equal(analyzePointFusionReport(changed).numericPass,false);
  const invalid=report();invalid.words[0]=invalid.comparisonWords[0]=0x7fc00000;
  assert.equal(analyzePointFusionReport(invalid).invalid,2);
  const stale=report();stale.comparisonWords[3]=0xa5a5a5a5;
  assert.throws(()=>analyzePointFusionReport(stale),/completion/);
});
test('component analyzer rejects fabricated medians, missing samples and nonpaired order',()=>{
  const wrong=report();wrong.timing.medianPerDispatchMs[1]=.1;
  assert.throws(()=>analyzePointFusionReport(wrong),/median/);
  const missing=report();missing.timing.rawMs[1].pop();
  assert.throws(()=>analyzePointFusionReport(missing),/durations/);
  const order=report();order.timing.order[1]=[0,1];
  assert.throws(()=>analyzePointFusionReport(order),/order/);
});
