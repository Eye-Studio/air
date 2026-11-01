import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {specializeParentFineReliefSource,specializeOverviewReliefSource} from '../shaders/webgpu/overview-relief-source.mjs';

const {ray,builder,manifest,window}=await loadRayTransport('specular');
const source=ray.createGlobalReliefWGSL(),range=builder.functionRange;
const output=specializeParentFineReliefSource(source,range);
const marker='// parentFineReliefSource:parent-v1-one-fine-no-point\n';
const names=['globalReliefHeaderOk','globalReliefSampleHeight','globalReliefField',
  'globalReliefTraceSample','globalReliefNormal','intersectGlobalReliefDistance'];

test('fine-parent changes only six pinned wrappers, preserving fine/coarse interpolation and large-world math',()=>{
  let restored=output.slice(marker.length);
  for(const name of names)restored=restored.replace(range(restored,name).text,range(source,name).text);
  assert.equal(restored,source);
  for(const name of ['globalReliefPrimaryHeight','globalReliefFineCoordinate','globalReliefFineWeight',
    'globalReliefCoarseHeight','globalReliefRadialAltitude','globalReliefTexel','globalReliefWrapX'])
    assert.equal(range(output,name).text,range(source,name).text);
  assert.equal(range(output,'globalReliefSampleHeight').text,
    'fn globalReliefSampleHeight(lat: f32, lon: f32) -> f32 {\n  return globalReliefPrimaryHeight(lat, lon);\n}');
  const normal=range(output,'globalReliefNormal').text;
  assert.match(normal,/let primaryCoordinate = globalReliefFineCoordinate/);
  assert.match(normal,/select\(globalRelief\[3\], 10800\.0, fineWeight > 0\.0\)/);
  assert.doesNotMatch(normal,/Point|Camera|ParentVersion/);
  assert.equal(normal.slice(normal.indexOf('  var east = cross(')),range(source,'globalReliefNormal').text.slice(range(source,'globalReliefNormal').text.indexOf('  var east = cross(')));
});

test('fine-parent keeps exact overview-version solver tail and rejects source drift/reapplication',()=>{
  const overview=specializeOverviewReliefSource(source,range);
  for(const name of ['globalReliefTraceSample','intersectGlobalReliefDistance'])
    assert.equal(range(output,name).text,range(overview,name).text);
  assert.match(range(output,'intersectGlobalReliefDistance').text,/let stepLimit = GLOBAL_RELIEF_MAX_STEPS/);
  for(const name of names){
    const text=range(source,name).text;
    assert.throws(()=>specializeParentFineReliefSource(source.replace(text,text.replace('{','{\n// drift')),range),/policy drift/);
  }
  for(const input of [output,overview]){
    assert.throws(()=>specializeParentFineReliefSource(input,range),/Unmodified/);
    assert.throws(()=>specializeOverviewReliefSource(input,range),/Unmodified/);
  }
});

function header(text,p){
  const body=text.slice(text.indexOf('{')+1,-1).replaceAll('&globalRelief','globalRelief').replace(/\b(\d+)u\b/g,'$1');
  return new Function('globalRelief','globalReliefIndexOk','arrayLength','floor','abs','u32','f32',
    'GLOBAL_RELIEF_HDR','GLOBAL_RELIEF_MAX_W','GLOBAL_RELIEF_MAX_H',body)(p,i=>i>=0&&i<p.length,
    p=>p.length,Math.floor,Math.abs,Math.trunc,Math.fround,16,4320,2160);
}
test('fine-parent header retains canonical checks on admitted domain, including padded GPU bindings',()=>{
  const p=new Float32Array(16+8+602*602);p.set([1,1,4,2,-10,100,2,0,0,24,602,35,12,.5,10800,0]);
  const old=range(source,'globalReliefHeaderOk').text,changed=range(output,'globalReliefHeaderOk').text;
  assert.equal(header(old,p),true);assert.equal(header(changed,p),true);
  const padded=new Float32Array(p.length+100);padded.set(p);assert.equal(header(changed,padded),true);
  for(const i of [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15])for(const value of [NaN,Infinity,-Infinity,-1,0,.5,2,10001]){
    const q=p.slice();q[i]=value;
    if(i===0||i===9||i===15){if(q[0]!==1||q[9]===0||q[15]!==0)assert.equal(header(changed,q),false);}
    else assert.equal(header(changed,q),header(old,q),`${i}:${value}`);
  }
});

const validator=process.env.AIR_WGSL_VALIDATOR;
test('actual Naga validates fine-parent selected transport modules for both bounds and wet/cloud profiles',{skip:!validator||!existsSync(validator)},t=>{
  let count=0;
  for(const reliefDirectionalBounds of [false,true])for(const primaryWater of [false,true])for(const cloudTransport of [false,true]){
    const params={maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater,cloudTransport,reliefDirectionalBounds};
    const modules=[];
    for(const build of [manifest.buildDirectTransportWGSL,manifest.buildGlassTransportWGSL,manifest.buildSpecularTransportWGSL])
      modules.push(...Object.values(build(ray,params).files));
    modules.push(manifest.buildRayPassWGSL(ray,'atmosphere',params));
    for(const original of modules){
      if(!original.includes('fn globalReliefHeaderOk('))continue;
      const changed=specializeParentFineReliefSource(original,range);
      const entry=changed.match(/@compute[\s\S]*?\bfn\s+(\w+)/)?.[1];assert.ok(entry);
      const selected=window.EngineWgslModuleSelector.selectStageModuleSource(changed,entry);
      assert.doesNotMatch(selected,/fn globalReliefPoint|fn globalReliefCamera|fn parentERPDirectionalTrace/);
      const run=spawnSync(validator,[],{input:selected,encoding:'utf8',windowsHide:true,timeout:30000});
      assert.ifError(run.error);assert.equal(run.status,0,run.stdout+run.stderr);count++;
    }
  }
  t.diagnostic(`Actual Naga modules validated: ${count}`);assert.ok(count>=16);
});
