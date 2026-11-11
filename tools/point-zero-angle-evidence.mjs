import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {composedReliefFixture,composedReliefShader} from './composed-relief-probe.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {boundFinitePointAngle} from '../engine/world/point-finite-angle-envelope.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function verifyPointZeroAngle(read,{field,uniforms,records,canonicalSource,selectorSource,historicalActual}){
  const json=n=>JSON.parse(read(n)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.resourcesDestroyed,10);
  assert.deepEqual(report.inputs,{field:sha(field),uniforms:sha(uniforms),records:sha(records),canonical:sha(canonicalSource)});
  const options={opaqueActorElision:false,affineVertical:true,heightPolynomial:true,supportCrossings:true,stablePointAngles:true};
  assert.deepEqual(report.options,options);assert.ok(read('probe/uniforms.bin').equals(uniforms));
  const window={};vm.runInNewContext(selectorSource,{window});const range=window.EngineWgslModuleSelector.functionRange;
  const candidate=buildPointZeroAngleSource(canonicalSource,range),fixture=composedReliefFixture(uniforms,records,field);
  assert.equal(read('probe/canonical.wgsl').toString(),canonicalSource);assert.equal(read('probe/candidate.wgsl').toString(),candidate);
  assert.equal(read('probe/original-probe.wgsl').toString(),composedReliefShader(canonicalSource,selectorSource,fixture.cases.length));
  assert.equal(read('probe/candidate-probe.wgsl').toString(),composedReliefShader(candidate,selectorSource,fixture.cases.length));
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.deepEqual(json('probe/cases.json'),fixture.cases);
  const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),model=buildComposedReliefEnvelope(packet,options);
  const contexts=fixture.contexts.map(c=>({...c,bound:model.querySegment(c)}));assert.deepEqual(json('probe/contexts.json'),contexts);
  const original=read('probe/original.bin'),actual=read('probe/candidate.bin');
  assert.ok(original.equals(historicalActual),'Canonical GPU run must match independently retained original samples');
  assert.ok(actual.equals(original),'This retained candidate cohort must remain byte-exact, including signed zeros');
  assert.equal(actual.length,fixture.cases.length*32);
  let bounded=0,unknown=0,changedComponents=0,maxFieldDelta=0,maxComponentDelta=0;
  fixture.cases.forEach((c,i)=>{
    const b=contexts[c.context].bound,bounds=b.status==='bounded'?[b.field,b.parent,b.altitude,b.mask,b.actor.height,b.actor.weight,b.camera.height,b.camera.weight]:null;
    for(let k=0;k<8;k++){
      const v=actual.readFloatLE(i*32+k*4),ref=original.readFloatLE(i*32+k*4);assert.ok(Number.isFinite(v)&&Number.isFinite(ref));
      const delta=Math.abs(v-ref);if(delta){changedComponents++;maxComponentDelta=Math.max(maxComponentDelta,delta);if(k===0)maxFieldDelta=Math.max(maxFieldDelta,delta);}
      if(bounds)assert.ok(bounds[k].min<=v&&v<=bounds[k].max,`component${k} case${i} enclosure`);
    }
    if(bounds)bounded++;else unknown++;
  });
  const cases=[];
  for(const x of [.5,1,2,6371000])for(const ratio of [-2,-1.000001,-1,-.5,0,.5,1,1.000001,2]){
    const y=Math.fround(x*2**-12*ratio);if(x<1&&y===0)continue;
    cases.push({x:Math.fround(x),y,branch:x>=1&&Math.abs(y)<=Math.fround(x*2**-12)?'linear':'atan'});
  }
  for(const x of [1,6371000])for(const y of [-(2**-127),-0,0,2**-127])cases.push({x,y,branch:'linear'});
  // JSON does not retain the sign of zero; binary input still does.
  assert.deepEqual(json('probe/angle-cases.json'),JSON.parse(JSON.stringify(cases)));
  assert.ok(read('probe/angle-input.bin').equals(Buffer.from(new Float32Array(cases.flatMap(c=>[c.y,c.x,0,0])).buffer)));
  const code=range(candidate,'pointHeightAngleFinite').text+`
@group(0) @binding(0) var<storage,read> cases:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${cases.length}u){return;}let c=cases[gid.x];
  outputs[gid.x]=vec4f(pointHeightAngleFinite(c.x,c.y),c.x,c.y,1.0);
}`;
  assert.equal(read('probe/angle.wgsl').toString(),code);
  for(const n of ['original','candidate','angle'])assert.ok(!json('probe/'+n+'-diagnostics.json').some(m=>m.type==='error'));
  const angles=read('probe/angle.bin');assert.equal(angles.length,cases.length*16);
  cases.forEach((c,i)=>{
    const v=angles.readFloatLE(i*16);assert.ok(Number.isFinite(v));assert.equal(angles.readFloatLE(i*16+12),1);
    const b=boundFinitePointAngle({min:c.y,max:c.y},{min:c.x,max:c.x});assert.ok(b.min<=v&&v<=b.max,`angle${i} enclosure`);
  });
  const result={fieldSamples:fixture.cases.length,bounded,unknown,changedComponents,maxFieldDelta,maxComponentDelta,angleControls:cases.length,linearControls:cases.filter(c=>c.branch==='linear').length};
  assert.deepEqual(report.result,result);return result;
}
