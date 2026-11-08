import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const h=await loadRayTransport('glass'),{ray,manifest}=h;
const fn=(code,name)=>h.window.EngineWgslModuleSelector.functionRange(code,name).text;
const legacy=ray.createRaySceneWGSL();
// Captured from the canonical WGSL before adding this option. JS source EOLs
// are not the contract: V8 template-literal WGSL bytes are.
// Independently derived from main 7b362a2e2 before selection. Do not depend on
// a moving remote ref or deep Git history in installed/shallow checkouts.
const LEGACY_SHA='88198d1dd1fa6146eaa0079805063c36f591d50d78c29460fb44469377828ad6';
const marker='\n  if (skipRing < 0.5 && uGravityBodyRadius() > 0.5) {';
const start=legacy.indexOf(marker),end=legacy.indexOf('\n  let bodyHit = intersectGravityBodyHit(ro, rd);',start);
const removed=legacy.slice(start,end),absent=legacy.slice(0,start)+legacy.slice(end);
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,lineLighting:false};
const builders=['buildDirectTransportWGSL','buildGlassTransportWGSL','buildSpecularTransportWGSL','buildGlossyTransportWGSL'];

test('default and explicit true preserve exact pre-change scene WGSL bytes',()=>{
 assert.equal(createHash('sha256').update(legacy).digest('hex'),LEGACY_SHA,
  'Default preserves authenticated main WGSL, including intersectBox');
 for(const options of [undefined,{}, {orbitalGeometry:true}])assert.equal(ray.createRaySceneWGSL(options),legacy);
 assert.equal(legacy.split(marker).length,2);assert.ok(end>start);
});

test('false removes only the canonical complete hoop/tube hit branch',()=>{
 const actual=ray.createRaySceneWGSL({orbitalGeometry:false});assert.equal(actual,absent);
 assert.match(removed,/intersectOrbitalHoops\(ro, rd\)/);assert.match(removed,/intersectOrbitalTube\(ro, rd\)/);
 assert.match(removed,/hit\.isRing = 1\.0/);
 assert.doesNotMatch(actual,/\b(?:intersectOrbitalHoops|intersectOrbitalTube|orbitalHoopNormalAt|orbitalTubeNormalAt)\s*\(/);
 for(const name of ['sampleGroundTexture','sampleNightTexture','intersectBox','traceOpaqueSceneEx','traceSceneResult','traceSceneEx','traceScene'])
  assert.equal(fn(actual,name),fn(legacy,name),name);
 const before=fn(legacy,'traceOpaqueSceneResult'),after=fn(actual,'traceOpaqueSceneResult');
 assert.equal(after,before.replace(removed,''));
 for(const witness of ['intersectSphere(ro, rd, center, radius)','intersectBox(ro, rd, boxes[i])','traceCharacter(ro, rd)','intersectGravityBodyHit(ro, rd)'])
  assert.ok(after.includes(witness),witness);
});

test('every active pass forwards explicit topology and keeps default equal to true',()=>{
 let sceneCalls=0;
 for(const pass of manifest.listRayPasses().filter(p=>p.status==='active')){
  const calls=[];const wrapped={...ray,createRaySceneWGSL(options){calls.push(options);return ray.createRaySceneWGSL(options);}};
  const defaultCode=manifest.buildRayPassWGSL(ray,pass.id,params);
  assert.equal(defaultCode,manifest.buildRayPassWGSL(ray,pass.id,{...params,orbitalGeometry:true}),pass.id);
  const code=manifest.buildRayPassWGSL(wrapped,pass.id,{...params,orbitalGeometry:false});
  for(const options of calls){assert.deepEqual({...options},{orbitalGeometry:false});sceneCalls++;}
  if(code.includes('fn traceOpaqueSceneResult('))assert.equal(fn(code,'traceOpaqueSceneResult'),fn(absent,'traceOpaqueSceneResult'),pass.id);
 }
 assert.ok(sceneCalls>=4,'All four declared scene chunk sites must be exercised');
});

test('all finalized transport graphs propagate absence through retained scene closures without changing input params',()=>{
 for(const primaryWater of [false,true])for(const build of builders){
  const input={...params,primaryWater,orbitalGeometry:false},before={...input};let calls=0;
  const wrapped={...ray,createRaySceneWGSL(options){assert.equal(options.orbitalGeometry,false);calls++;return ray.createRaySceneWGSL(options);}};
  const graph=manifest[build](wrapped,input);assert.deepEqual(input,before);assert.ok(calls>0);assert.ok(Object.keys(graph.files).length>0);
  for(const [name,code]of Object.entries(graph.files)){
   if(code.includes('fn traceOpaqueSceneResult('))assert.equal(fn(code,'traceOpaqueSceneResult'),fn(absent,'traceOpaqueSceneResult'),`${build}/${name}`);
  }
  assert.deepEqual(manifest[build](ray,{...params,primaryWater}),manifest[build](ray,{...params,primaryWater,orbitalGeometry:true}),build);
 }
});

test('malformed options reject in factory and every pass/graph, including passes with no scene chunk',()=>{
 for(const value of [null,0,1,'false',[],{},NaN]){
  assert.throws(()=>ray.createRaySceneWGSL({orbitalGeometry:value}),/orbitalGeometry/);
  for(const pass of manifest.listRayPasses().filter(p=>p.status==='active'))
   assert.throws(()=>manifest.buildRayPassWGSL(ray,pass.id,{...params,orbitalGeometry:value}),/orbitalGeometry/);
  for(const build of builders)assert.throws(()=>manifest[build](ray,{...params,orbitalGeometry:value}),/orbitalGeometry/);
 }
 for(const options of [null,0,'false',[],{unknown:true}])assert.throws(()=>ray.createRaySceneWGSL(options));
});

test('absence specialization fails closed if canonical branch marker is ambiguous or missing',()=>{
 const source=readFileSync(new URL('../shaders/webgpu/ray-scene.js',import.meta.url),'utf8');
 const branch='  if (skipRing < 0.5 && uGravityBodyRadius() > 0.5) {';
 for(const changed of [source.replace(branch,'  if (skipRing <= 0.5 && uGravityBodyRadius() > 0.5) {'),
  source.replace(branch,branch+'\n'+branch)]){
  const scope={window:{}};vm.runInNewContext(changed,scope);
  assert.throws(()=>scope.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL({orbitalGeometry:false}),/Canonical orbital/);
 }
});
