import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildGlobalFirstSunSource as build} from '../tools/research/global-first-sun.mjs';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';

const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const source=h.manifest.buildRayPassWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),'atmosphere',{
  maxSpheres:32,worldGeometry:true,orbitalGeometry:false,globalRelief:true,primaryWater:false,cloudTransport:false,
  reliefSourceCapability:'point-pair-v3-v4'});
const changed=build(source,selector.functionRange);
const early='  if (sphereT > 0.0) { out.t = sphereT; return out; }\n';
const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';

test('actual point-pair atmosphere candidate validates as a full selected Naga module', {skip:!existsSync(validator)},()=>{
  const selected=selector.selectStageModuleSource(changed,'atmosphereMain');
  assert.match(selected,/fn globalFirstSunOcclusionHit\(/);
  const result=spawnSync(validator,[],{input:selected,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
  assert.match(result.stdout,/PASS Naga/);
});

test('actual runtime point-pair source changes only optical call and appended exact clone',()=>{
  const helper=selector.functionRange(changed,'globalFirstSunOcclusionHit');
  assert.equal(helper.text.replace('fn globalFirstSunOcclusionHit(','fn intersectGravityBodyDistanceHit(').replace(early,''),
    selector.functionRange(source,'intersectGravityBodyDistanceHit').text);
  assert.equal(changed.slice(0,helper.start),source.replace(
    'let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);',
    'let blocked = globalFirstSunOcclusionHit(pos + up * SURFACE_RAY_BIAS, sunDir).t;')+'\n');
  for(const name of ['intersectGravityBodyDistanceHit','intersectGravityBodyHit','intersectGravityBody',
    'intersectGlobalReliefDistance','globalReliefField','integrateAtmosphereSegment']){
    if(new RegExp('\\bfn '+name+'\\(').test(source))
      assert.equal(selector.functionRange(changed,name).text,selector.functionRange(source,name).text);
    else assert.doesNotMatch(changed,new RegExp('\\bfn '+name+'\\('));
  }
  assert.doesNotMatch(source,/fn integrateAtmosphereSegmentBounded\(/);
});

test('pins, declaration uniqueness, reapplication, namespace and forged ranges reject',()=>{
  assert.throws(()=>build(changed,selector.functionRange),/collision/);
  for(const name of ['intersectGravityBodyDistanceHit','opticalDepthToSun','terrainExplicitRayMinT','intersectGravityBody']){
    const part=selector.functionRange(source,name);
    assert.throws(()=>build(source.slice(0,part.start)+part.text.replace('{','{\n  // drift')+source.slice(part.end),selector.functionRange),/drift/);
    assert.throws(()=>build(source+'\n'+part.text,selector.functionRange),/Unique/);
  }
  assert.throws(()=>build(source+'\nvar<private> globalFirstSunOther:u32;',selector.functionRange),/collision/);
  assert.throws(()=>build(source,(text,name)=>({...selector.functionRange(text,name),start:0})),/drift/);
  assert.throws(()=>build(source,(text,name)=>({...selector.functionRange(text,name),end:text.length+1})),/drift/);
  assert.throws(()=>build(source+'\n/*',selector.functionRange),/comment/);
});

function executable(name){
  const range=selector.functionRange(changed,name);
  let body=selector.maskStageComments(range.text);
  body=body.slice(body.indexOf('{')+1,-1)
    .replace(/\bvar out: GravityBodyHit;/,'let out = {};').replace(/\bvar\b/g,'let');
  return new Function('ro','rd','api',`with(api){${body}}`);
}
const original=executable('intersectGravityBodyDistanceHit'),candidate=executable('globalFirstSunOcclusionHit');
function run(fn,c){
  const ro={origin:true},rd={direction:true},calls={global:0,local:0,shell:0,masks:[]};
  const queryArgs=(a,b)=>{assert.equal(a,ro);assert.equal(b,rd);};
  const api={uGravityBodyRadius:()=>c.radius,globalReliefEnabled:()=>c.enabled,
    intersectGlobalReliefDistance(a,b,min,max){queryArgs(a,b);assert.equal(min,.01);assert.equal(max,1e12);calls.global++;return c.relief;},
    intersectGravityBodyShellRange(a,b,r){queryArgs(a,b);assert.equal(r,c.radius);calls.shell++;return {x:c.near,y:c.far};},
    gravityBodySphereRootMasked(a,b,t){queryArgs(a,b);calls.masks.push(t);return t===c.near?c.maskNear:c.maskFar;},
    terrainExplicitRayMinT(a){assert.equal(a,ro);return .001;},
    intersectTerrainPatch(a,b,min,max){queryArgs(a,b);assert.equal(min,.001);assert.equal(max,1e12);calls.local++;return {x:c.local,yzw:[1,0,0]};},
    vec3f:(...values)=>values.length===1?[values[0],values[0],values[0]]:values,
    vec4f:(value,normal)=>({x:value,yzw:normal}),select:(a,b,condition)=>condition?b:a};
  return {out:fn(ro,rd,api),calls};
}

test('CPU execution of actual bodies preserves Boolean result across mocked root/mask/local cases',()=>{
  let cases=0,skipped=0,localFallbacks=0;
  for(const radius of [0,.5,6371000])for(const enabled of [false,true])
  for(const relief of [-1,0,.01,.011,2,NaN])for(const near of [-1,0,.01,1,4])for(const far of [-1,0,.01,2,8])
  for(const maskNear of [false,true])for(const maskFar of [false,true])for(const local of [-1,0,.0005,.001,.01,1,100,NaN]){
    const c={radius,enabled,relief,near,far,maskNear,maskFar,local},a=run(original,c),b=run(candidate,c);
    assert.equal(b.out.t>0,a.out.t>0);assert.equal(b.calls.global,a.calls.global);assert.equal(b.calls.shell,a.calls.shell);
    assert.deepEqual(b.calls.masks,a.calls.masks);
    assert.equal(b.calls.global,radius>=.5&&enabled?1:0);
    if(radius<.5){assert.equal(b.calls.local,0);continue;}
    const admitted=enabled?(relief>.01&&!(relief===near?maskNear:maskFar))
      :(near>.01&&!maskNear||far>.01&&!maskFar);
    assert.equal(b.calls.local,admitted?0:1);assert.equal(a.calls.local,1);
    if(admitted)skipped++;else localFallbacks++;cases++;
  }
  assert.ok(cases>10000&&skipped>0&&localFallbacks>0);
});
