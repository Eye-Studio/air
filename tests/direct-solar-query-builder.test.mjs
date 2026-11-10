import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const h=await loadRayTransport('direct');
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,
  lineLighting:false,globalRelief:true,proPrimarySkyMiss:true};
const base=h.manifest.buildDirectTransportWGSL(h.ray,params);
const create=h.window.EngineDirectSolarQueryBuilder.createSolarQueryDirectTransport;
const graph=create(base),range=(source,name)=>h.builder.functionRange(source,name).text;
test('surface solar split has seven stages and aligned48B records without input mutation',()=>{
  assert.equal(graph.manifest.bytesPerPixel,48);assert.equal(base.manifest.bytesPerPixel,16);
  assert.deepEqual(Object.keys(graph.files),Array.from(graph.manifest.stageCatalog,s=>s.file));
  assert.equal(Object.keys(graph.files).length,7);
  assert.deepEqual(Array.from(graph.manifest.layouts.DirectCompactPixel.members,m=>m.offset),[0,12,16,28,32]);
  assert.deepEqual(graph.manifest.tileABI,base.manifest.tileABI);
  for(const source of Object.values(graph.files))assert.match(source,/solarOrigin: vec3f, solarState: u32/);
});
test('one canonical body query is isolated from unchanged optical integration and solar color',()=>{
  const body=graph.files['direct-solar-air-body.wgsl'],resolved=graph.files['direct-solar-lighting.wgsl'];
  assert.equal(range(body,'intersectGravityBody'),range(base.files['direct-solar-lighting.wgsl'],'intersectGravityBody'));
  assert.doesNotMatch(body,/fn (?:opticalDepthToSun|shadeSolarInternal)\(/);
  assert.doesNotMatch(resolved,/fn intersectGravityBody\(/);
  assert.equal(range(resolved,'shadeSolarInternal'),range(base.files['direct-solar-lighting.wgsl'],'shadeSolarInternal'));
  const optical=range(resolved,'opticalDepthToSun');
  assert.match(optical,/for \(var i = 0; i < 4;/);
  assert.match(optical,/solarState != 3u/);assert.match(optical,/solarState = 4u/);
});
test('wet, cloudy, repeated transforms and gate drift fail closed',()=>{
  assert.throws(()=>create(h.manifest.buildDirectTransportWGSL(h.ray,{...params,primaryWater:true})),/dry compact/);
  assert.throws(()=>create(h.manifest.buildDirectTransportWGSL(h.ray,{...params,cloudTransport:true})),/cloud transport/);
  assert.throws(()=>create(graph),/dry compact/);
  const changed=structuredClone(base);
  changed.files['direct-solar-lighting.wgsl']=changed.files['direct-solar-lighting.wgsl'].replace('sunDiff > 0.0001','sunDiff > 0.001');
  assert.throws(()=>create(changed),/gates changed/);
});
test('receiver origin, source direction and radial bias drift reject before gathering mismatched roots',()=>{
  for(const [before,after]of [
    ['  let pos = ro + rd * hit.t;','  let pos = ro + rd * (hit.t + 1.0);'],
    ['sunColor = sunAtmosphereColor(pos);','sunColor = sunAtmosphereColor(pos + hit.normal);'],
    ['  let up = normalize(pos - uBodyCenter());','  let up = normalize(pos);'],
    ['intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir)','intersectGravityBody(pos, sunDir)'],
    ['  let od = opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight);','  let od = opticalDepthToSun(pos, -sunDir, atmosphereRadius, scaleHeight);'],
  ]){
    const changed=structuredClone(base),file='direct-solar-lighting.wgsl';
    assert.ok(changed.files[file].includes(before));changed.files[file]=changed.files[file].replace(before,after);
    assert.throws(()=>create(changed),/policy changed/);
  }
  const changed=structuredClone(base),file='direct-solar-lighting.wgsl';
  const color=range(changed.files[file],'sunAtmosphereColor');
  changed.files[file]=changed.files[file].replace(color,color.replace('normalize(u.sunDirIntensity.xyz)','normalize(-u.sunDirIntensity.xyz)'));
  assert.throws(()=>create(changed),/policy changed/);
  const gated=structuredClone(base);
  gated.files[file]=gated.files[file].replace('  var outCol = prior;', '  if (hit.t < 1.0) { return prior; }\n  var outCol = prior;');
  assert.throws(()=>create(gated),/receiver policy changed/);
});
test('actual emitted modules pass Naga when validator is available',t=>{
  const validator=new URL('../native/target/debug/wgsl-validate.exe',import.meta.url);
  if(!existsSync(validator)){t.skip('Naga executable unavailable');return;}
  for(const [file,source]of Object.entries(graph.files)){
    const result=spawnSync(fileURLToPath(validator),[],{input:source,encoding:'utf8'});
    assert.equal(result.status,0,file+': '+result.stderr);
  }
});
