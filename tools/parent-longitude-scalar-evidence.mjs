import assert from 'node:assert/strict';
import vm from 'node:vm';
import {composedReliefFixture} from './composed-relief-probe.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildParentZeroLongitudeSource} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {boundFiniteParentLongitude} from '../engine/world/parent-finite-longitude-envelope.mjs';

export function verifyParentLongitudeScalar(read,{upstream,selectorSource}){
  const json=name=>JSON.parse(read(name)),owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.validationError,undefined);
  assert.equal(report.resourcesDestroyed,8);assert.equal(report.adapter.vendor,'nvidia');
  assert.deepEqual(report.pipelines.map(p=>p.name),['scalar','angles']);
  for(const p of report.pipelines)assert.ok(Number.isFinite(p.prepareMs)&&p.prepareMs>=0);
  assert.equal(report.sourceArchive,upstream.manifest.sha256);
  const get=n=>upstream.blob(upstream.archive.cases.attribution.files['probe/'+n]);
  const field=get('global-relief.bin'),uniforms=get('query-uniforms-sun-0-horizon.bin'),records=get('query-samples-sun-0-horizon.bin');
  assert.ok(read('probe/field.bin').equals(field));assert.ok(read('probe/uniforms.bin').equals(uniforms));
  const fixture=composedReliefFixture(uniforms,records,field);
  assert.ok(read('probe/input.bin').equals(fixture.input));assert.deepEqual(json('probe/cases.json'),fixture.cases);
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const candidate=buildParentZeroLongitudeSource(buildPointZeroAngleSource(get('budget-candidate-atmosphere.wgsl').toString(),selector.functionRange),selector);
  assert.equal(read('probe/candidate.wgsl').toString(),candidate);
  const shader=selector.selectStageModuleSource(candidate+`
struct QaCase {ro:vec4f,rd:vec4f,sampleTime:vec4f,}
@group(1) @binding(0) var<storage,read> inputs:array<QaCase>;
@group(1) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=${fixture.cases.length}u){return;}let c=inputs[gid.x];
 let pos=c.ro.xyz+c.rd.xyz*c.sampleTime.x;outputs[gid.x]=vec4f(globalReliefField(pos),0.0,0.0,1.0);
}`,'main');
  assert.equal(read('probe/scalar.wgsl').toString(),shader);
  const options={affineVertical:true,heightPolynomial:true,supportCrossings:true,stablePointAngles:true,finiteParentLongitude:true};
  assert.deepEqual(json('probe/options.json'),options);
  const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),model=buildComposedReliefEnvelope(packet,options);
  const contexts=fixture.contexts.map(c=>({...c,bound:model.querySegment(c)}));
  assert.deepEqual(json('probe/contexts.json'),contexts);
  const actual=read('probe/scalar.bin');assert.equal(actual.length,fixture.cases.length*16);
  let bounded=0,unknown=0;
  for(const [i,c]of fixture.cases.entries()){
    const value=actual.readFloatLE(i*16),b=contexts[c.context].bound;
    assert.ok(Number.isFinite(value));assert.equal(actual.readFloatLE(i*16+12),1);
    assert.equal(actual.readFloatLE(i*16+4),0);assert.equal(actual.readFloatLE(i*16+8),0);
    if(b.status==='bounded'){assert.ok(b.field.min<=value&&value<=b.field.max);bounded++;}else unknown++;
  }
  for(const [name,sign]of [['inside-control',-1],['outside-control',1]]){
    const context=contexts.findIndex(c=>c.name===name);assert.ok(context>=0);
    fixture.cases.forEach((c,i)=>{if(c.context===context)assert.ok(sign*actual.readFloatLE(i*16)>1000);});
  }
  const controls=[];
  for(const x of [.49,.5,.92,1,2])for(const ratio of [-2,-1.000001,-1,-.5,0,.5,1,1.000001,2]){
    if(x<.5&&ratio===0)continue;controls.push({x:Math.fround(x),y:Math.fround(x*2**-12*ratio)});
  }
  for(const y of [-(2**-127),-0,0,2**-127])controls.push({x:Math.fround(.92),y});
  // JSON does not preserve negative zero; the binary control buffer does.
  assert.deepEqual(json('probe/angles.json'),JSON.parse(JSON.stringify(controls)));
  assert.ok(read('probe/angle-input.bin').equals(Buffer.from(new Float32Array(controls.flatMap(c=>[c.y,c.x,0,0])).buffer)));
  const angleCode=selector.functionRange(candidate,'globalReliefLongitudeFinite').text+`
@group(0) @binding(0) var<storage,read> inputs:array<vec4f>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=${controls.length}u){return;}let c=inputs[gid.x];outputs[gid.x]=vec4f(globalReliefLongitudeFinite(c.x,c.y),c.x,c.y,1.0);
}`;
  assert.equal(read('probe/angles.wgsl').toString(),angleCode);
  const angles=read('probe/angles.bin');assert.equal(angles.length,controls.length*16);
  controls.forEach((c,i)=>{
    const b=boundFiniteParentLongitude({min:c.y,max:c.y},{min:c.x,max:c.x}),v=angles.readFloatLE(i*16);
    assert.ok(Number.isFinite(v)&&b.min<=v&&v<=b.max);assert.equal(angles.readFloatLE(i*16+12),1);
    const echoedY=angles.readFloatLE(i*16+4);
    assert.ok(echoedY===c.y||Math.abs(c.y)<2**-126&&echoedY===0);
    assert.equal(angles.readFloatLE(i*16+8),c.x);
  });
  for(const name of ['scalar','angles'])assert.ok(!json('probe/'+name+'-diagnostics.json').some(m=>m.type==='error'));
  const result={samples:fixture.cases.length,bounded,unknown,angleControls:controls.length};
  assert.deepEqual(report.result,result);return result;
}
