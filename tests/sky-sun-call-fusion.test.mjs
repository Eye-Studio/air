// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { transformSkySunCallFusion as transform, SKY_SUN_CALL_FUSION_MANIFEST } from '../tools/sky-sun-call-fusion.mjs';

const loaded = await loadRayTransport('specular'), selector = loaded.window.EngineWgslModuleSelector;
const original = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
const changed = transform(original, selector);
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);

test('entry-v0 historical: one camera/volume optical-depth call; all retained original functions stay byte-identical', () => {
  const masked = selector.maskStageComments(changed);
  assert.equal((masked.match(/\bopticalDepthToSun\s*\(/g) || []).length, 3);
  assert.equal((selector.maskStageComments(original).match(/\bopticalDepthToSun\s*\(/g) || []).length, 4);
  assert.equal((fn(changed, 'qaSkySunFused').match(/\bopticalDepthToSun\s*\(/g) || []).length, 1);
  const reachableOriginal = selector.selectStageModuleSource(original, 'specularMain');
  for (const n of names(reachableOriginal)) {
    if (n === 'getSkyColorInternal') continue;
    if (names(changed).includes(n)) assert.equal(fn(changed, n), fn(original, n), n);
    else assert.equal(n, 'integrateAtmosphereSegment');
  }
  const attrs = code => selector.maskStageComments(code).match(/@(?:group|binding|compute|workgroup_size)\b[^\n]*/g);
  assert.deepEqual(attrs(changed), attrs(original));
  assert.doesNotMatch(masked, /var<private>|workgroupBarrier/);
});

test('entry-v0 historical: getSky edit is exactly reversible; camera extinction and double bias stay original', () => {
  const insertion = `  let qaSkySun = qaSkySunFused(rd, bodyBlockRay, uCamPos() + localUp * SURFACE_RAY_BIAS,
    sunDir, atmosphereRadiusForSun, scaleHeightForSun);
`;
  const reversed = fn(changed, 'getSkyColorInternal').replace(insertion, '')
    .replace('qaSkySun.cameraDepth', 'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)')
    .replace('qaSkySun.atmosphere', 'integrateAtmosphereSegment(rd, bodyBlockRay, false)');
  assert.equal(reversed, fn(original, 'getSkyColorInternal'));
  assert.match(fn(changed, 'opticalDepthToSun'), /pos \+ up \* SURFACE_RAY_BIAS/);
  assert.match(fn(changed, 'getSkyColorInternal'), /betaR \+ betaM \* 0\.35/);
  assert.match(fn(changed, 'qaSkySunPrepareVolume'), /let extinction = betaR \+ betaM;/);
});

test('entry-v0 historical: volume quadrature and sequential reduction expressions are retained', () => {
  const old = fn(original, 'integrateAtmosphereSegment'), fused = fn(changed, 'qaSkySunFused');
  const start = old.indexOf('    if (odSun >= 0.0) {'), end = old.indexOf('\n  }\n  let alpha =');
  assert.ok(fused.includes(old.slice(start, end)));
  for (const expr of ['let fi = (f32(i) + 0.5) / 12.0;',
    'samplePos = uCamPos() + rd * (pathStart + path * fi);',
    'density = atmosphereDensity(samplePos, scaleHeight);',
    'segmentTransmittance = exp(-extinction * density * stepLen);']) assert.ok(fused.includes(expr));
  assert.match(fused, /let i = phase - 1;/); assert.match(fused, /phase < 13/);
});

// Execute the actual helper control flow with scalar stand-ins for vectors.
// This tests query policy/order, NOT WGSL numeric equivalence or GPU execution.
function scalarHelper() {
  const convert = name => fn(changed, name)
    .replace(/^fn (\w+)\(([\s\S]*?)\) -> \w+/, (_, n, args) => `function ${n}(${args.split(',').map(a => a.trim().split(':')[0]).filter(Boolean).join(',')})`)
    .replace(/var (state|volume): QaSkySunVolume;/g, 'let $1 = emptyVolume();')
    .replace('var result: QaSkySunResult;', 'let result = {cameraDepth:0, atmosphere:0};')
    .replace(/\bvar\b/g, 'let');
  const program = convert('qaSkySunPrepareVolume') + '\n' + convert('qaSkySunFused');
  return (z, range, maxDist = -1) => {
    const queries = [];
    const fields = ['enabled','sunDir','atmosphereRadius','scaleHeight','pathStart','path','stepLen','betaR','betaM','extinction','phaseR','phaseM'];
    const constructor = (...v) => Object.fromEntries(fields.map((k, i) => [k, v[i]]));
    const run = new Function('u','normalize','uCamPos','uBodyCenter','uGravityBodyRadius',
      'intersectGravityBodyShellRange','max','min','vec3f','vec4f','clamp','dot','pow','f32','exp',
      'atmosphereDensity','opticalDepthToSun','solarIrradiance','emptyVolume','QaSkySunVolume',
      'BODY_ATMOSPHERE_THICKNESS','BODY_ATMOSPHERE_SCALE_HEIGHT','SURFACE_RAY_BIAS','maxDist',
      program + '\nreturn qaSkySunFused(1,maxDist,100,2,2000,10);');
    const output = run({atmosphereParams:{z,w:1},sunDirIntensity:{xyz:3,w:1},atmosphereColor:{x:1}},
      x=>x,()=>0,()=>-1000,()=>1000,()=>range,Math.max,Math.min,x=>x,(...x)=>x,
      (x,lo,hi)=>Math.min(hi,Math.max(lo,x)),x=>x,Math.pow,x=>x,Math.exp,
      ()=>0.01,(...args)=>{queries.push(args);return 1;},()=>1,
      ()=>constructor(false,...Array(12).fill(0)),constructor,100,8,0.01,maxDist);
    return { queries, output };
  };
}
test('entry-v0 historical: actual helper policy preserves counts 0/1/12/13, half threshold and empty paths', () => {
  const run = scalarHelper();
  for (const z of [0, 0.49, 0.5, 0.51, 1, NaN]) for (const range of [{x:0,y:12},{x:2,y:1},{x:0,y:0.00001}]) {
    const r = run(z, range), camera = z > 0.5 ? 1 : 0;
    const volumes = !(z < 0.5) && !(range.y <= Math.max(range.x,0))
      && !(Math.max(range.y-Math.max(range.x,0),0) <= 0.0001) ? 12 : 0;
    assert.equal(r.queries.length, camera + volumes);
    if (camera) assert.deepEqual(r.queries[0], [100,2,2000,10]);
    if (volumes) for (let i=0;i<12;i++) {
      const q=r.queries[camera+i]; assert.equal(q[0], Math.max(range.x,0)+(range.y-Math.max(range.x,0))*((i+0.5)/12));
      assert.deepEqual(q.slice(1), [3,1100,8]);
    }
  }
  assert.equal(run(1,{x:0,y:12},0.00001).queries.length,1);
});

test('entry-v0 historical: pins/collisions reject and metadata never admits production or performance', () => {
  for (const text of [original+' ', original+'\nconst qaSkySunFused = 0u;', original.replace('12.0;', '11.0;')]) assert.throws(()=>transform(text,selector));
  assert.throws(()=>transform(original,{}));
  assert.ok(Object.isFrozen(SKY_SUN_CALL_FUSION_MANIFEST));
  assert.equal(SKY_SUN_CALL_FUSION_MANIFEST.qaOnly,true);
  for (const key of ['portableWgslCertificate','qualityAccepted','performanceAccepted','ordinaryAccepted']) assert.equal(SKY_SUN_CALL_FUSION_MANIFEST[key],false);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe'].find(existsSync);
test('entry-v0 historical: existing Naga validates fused current Solar without GPU execution', {skip:!validator||!existsSync(validator)},()=>{
  const run=spawnSync(validator,[],{input:changed,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(run.error);assert.equal(run.status,0,run.stdout+run.stderr);
});
