// Rejected source probe audit only. No runtime capability or GPU equivalence claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDrySpecular } from '../native/tools/compact-dry-specular.mjs';
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const h = await loadRayTransport('specular');
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  lineLighting: true, globalSupportStep: false, dryWaterSource: true };
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const graph = compactDrySpecular(h.manifest.buildSpecularTransportWGSL(ray, params),
  { params, builder: h.builder });
const solar = graph.files['specular-solar-lighting.wgsl'];
const local = graph.files['specular-lighting.wgsl'];
function fn(source,name) {
  const start=source.indexOf(`fn ${name}(`); assert.ok(start>=0,name);
  const open=source.indexOf('{',start); let end=open+1,depth=1;
  while(depth) { if(source[end]==='{')depth++; if(source[end]==='}')depth--;end++; }
  return source.slice(start,end);
}
function block(source, marker) {
  const start=source.indexOf(marker);assert.ok(start>=0,marker);
  const open=source.indexOf('{',start);let end=open+1,depth=1;
  while(depth) {if(source[end]==='{')depth++;if(source[end]==='}')depth--;end++;}
  return source.slice(start,end)+'\n';
}
const helper=fn(solar,'shadeSolarInternal');
const marker='  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001) {';
const solarBlock=block(helper,marker);
const candidateHelper=helper.replace(solarBlock,'');
const candidate=solar.replace(helper,candidateHelper);
const f=Math.fround;
const finiteAdmission=(atmosphere,intensity)=>Number.isFinite(atmosphere)&&Number.isFinite(intensity)
  && atmosphere<=f(.5)&&intensity===0;
const enabled = new Function('atmosphere','intensity',
  'return '+solarBlock.slice(marker.indexOf('if (')+4,solarBlock.indexOf(') {'))
    .replaceAll('u.atmosphereParams.x','atmosphere').replaceAll('u.sunDirIntensity.w','intensity')
    .replaceAll('0.5','Math.fround(0.5)').replaceAll('0.001','Math.fround(0.001)')+';');

test('rewrite removes exactly the guarded solar block from actual compact Lab source', () => {
  assert.equal(helper.split(solarBlock).length,2);
  const at=solar.indexOf(helper);
  assert.equal(candidate.slice(0,at),solar.slice(0,at));
  assert.equal(candidate.slice(at+candidateHelper.length),solar.slice(at+helper.length));
  for(const name of ['specularSolarLight','specularMain','getSkyColor','getSkyColorInternal','waterAttenuation']) {
    assert.equal(fn(candidate,name),fn(solar,name),name);
  }
  const night='  if (hit.isGravityBody > 0.5) {';
  assert.equal(candidateHelper.slice(candidateHelper.indexOf(night)),helper.slice(helper.indexOf(night)));
  assert.match(candidateHelper,/let sunDir = normalize\(u.sunDirIntensity.xyz\)/);
  assert.doesNotMatch(candidateHelper,/directionalShadow\(/);
});

test('finite captured-word admission rejects Sun ON and every changed captured scalar', () => {
  for(const atmosphere of [-1,0,f(.5),f(.50000006),1]) {
    for(const intensity of [-1,-0,0,f(1e-30),f(.001),f(.0010001),1]) {
      const admitted=finiteAdmission(atmosphere,intensity);
      if(admitted) assert.equal(enabled(atmosphere,intensity),false);
      assert.equal(admitted,atmosphere<=f(.5)&&intensity===0);
    }
  }
  assert.equal(finiteAdmission(1,1),false);
  assert.equal(enabled(1,1),true,'positive Sun control requires canonical Solar');
  const snapshot=Object.freeze({atmosphere:f(.5),intensity:0});
  assert.equal(finiteAdmission(snapshot.atmosphere,snapshot.intensity),true);
  assert.equal(finiteAdmission(1,snapshot.intensity),false);
  assert.equal(finiteAdmission(snapshot.atmosphere,1),false);
  assert.equal(finiteAdmission(snapshot.atmosphere,snapshot.intensity),true,'captured view is not live mutable state');
  for(const invalid of [NaN,Infinity,-Infinity]) {
    assert.equal(finiteAdmission(invalid,0),false);
    assert.equal(finiteAdmission(0,invalid),false);
  }
});

test('admitted non-gravity shaded opaque Solar retains prior, including emissive and signed-zero lanes', () => {
  const prefix=helper.slice(helper.indexOf('{')+1,helper.indexOf('  let sunDir'));
  assert.equal(prefix, '\n  if (hit.emission > 0.001) { return prior; }\n  let pos = ro + rd * hit.t;\n  var outCol = prior;\n');
  assert.ok(candidateHelper.endsWith('  return outCol;\n}'));
  // Exact helper control-flow slice: emitted returns precede all Solar work;
  // non-emitted no-Sun opaque has no mutation between prior initialization and
  // the preserved gravity-only tail. This is not a CPU replacement for WGSL.
  const middle=candidateHelper.slice(candidateHelper.indexOf('  var outCol = prior;')+'  var outCol = prior;'.length,
    candidateHelper.indexOf('  if (hit.isGravityBody > 0.5)'));
  assert.equal(middle.trim(),'let sunDir = normalize(u.sunDirIntensity.xyz);');
  const evaluate=(prior,emission,atmosphere,intensity,candidateMode)=>{
    if(emission>f(.001)) return prior;
    if(!candidateMode&&enabled(atmosphere,intensity)) throw Error('Solar body required');
    return prior; // nonGravity excludes unchanged night tail
  };
  for(const emission of [0,f(.001),f(.0010001),4]) {
    const prior=new Float32Array([-0,f(.125),f(1e-30)]);
    assert.deepEqual(new Uint32Array(evaluate(prior,emission,0,0,false).buffer),
      new Uint32Array(evaluate(prior,emission,0,0,true).buffer));
  }
  assert.throws(()=>evaluate(new Float32Array(3),0,1,1,false),/Solar body required/);
});

test('Solar cannot be skipped: Local sky is zero and Solar retains positive sky/status/water corrections', () => {
  const localLeaf=fn(local,'specularLightLeaf'), solarLeaf=fn(solar,'specularSolarLight');
  assert.match(localLeaf,/if \(leaf.hit.t < 0.0\) \{ return vec3f\(0.0\); \}/);
  assert.doesNotMatch(localLeaf,/getSkyColor\(/);
  assert.match(solarLeaf,/if \(sky\) \{\s*let skyColor = getSkyColor\(leaf.rd\);/);
  assert.match(solarLeaf,/if \(waterMode\) \{ return skyColor \* waterAttenuation\(leaf.waterPath\); \}/);
  assert.match(solarLeaf,/if \(!\(leaf.status == f32\(WATER_SEC_OPAQUE\)\)\) \{ return vec3f\(0.0\); \}/);
  assert.match(solarLeaf,/if \(!\(leaf.useShaded > 0.5\)\) \{ return leaf.hit.color; \}/);
  assert.match(solarLeaf,/if \(waterMode\) \{ color \*= waterAttenuation\(leaf.waterPath\); \}/);
  assert.equal(fn(candidate,'specularMain'),fn(solar,'specularMain'),'stage and dispatch body retained');
  const sky=fn(solar,'getSkyColorInternal');
  assert.match(sky,/let stars = getStarField\(rotateY\(rd, uSkyRotation\(\)\)\) \* skyVisible;/);
  assert.match(sky,/if \(u.atmosphereParams.z < 0.5\) \{\s*return stars \+ rawSunDisk \+ orbitalRingSkyGlow\(rd, uCamPos\(\)\);/);
  // Even intensity=0 only zeros rawSunDisk: positive star radiance remains.
  // This is a symbolic source witness, not an actual rendered positive pixel.
  const starLane=f(.125), rawSunLane=f(0), ringLane=f(0);
  assert.ok(f(f(starLane+rawSunLane)+ringLane)>0);
});

test('existing view validates all captured words before GPU upload; no runtime probe remains', async () => {
  const source=await read('native/src/gfx/pro_trace.rs');
  const write=source.indexOf('write_uniforms(&mut words, frame, view);');
  const finite=source.indexOf('if words.iter().any(|v| !v.is_finite())',write);
  const upload=source.indexOf('let uniform = device.create_buffer_init',write);
  assert.ok(write>=0 && finite>write && upload>finite);
  assert.doesNotMatch(source,/no_sun_snapshot|admits_no_sun_solar/);
  const transport=await read('native/src/gfx/pro_transport.rs');
  assert.doesNotMatch(transport,/noSunSolarProbe|AIR_ANDROID_NO_SUN_SOLAR/);
});
