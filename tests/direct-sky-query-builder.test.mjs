import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('direct');
const params = { maxSpheres:32, worldGeometry:true, orbitalGeometry:false,
  primaryWater:false, globalRelief:true, lineLighting:true,
  cloudTransport:false, proPrimarySkyMiss:true };
const base = h.manifest.buildDirectTransportWGSL(h.ray, params);
const create = h.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport;
const graph = create(base);
const range = (source, name) => h.builder.functionRange(source, name).text;
const fn = (file, name) => range(graph.files[file], name);
const prepare = 'direct-prepare.wgsl';
const sunPrepare = 'direct-sky-sun-prepare.wgsl';
const resolve = 'direct-sky-resolve.wgsl';
const compact = text => text.replace(/\s+/g, '');
const replaceOnce = (text, from, to) => {
  assert.equal(text.split(from).length, 2, 'mutation must hit exactly one source boundary');
  return text.replace(from, to);
};
function mutatePrepare(from, to) {
  const changed = structuredClone(base);
  changed.files[prepare] = replaceOnce(changed.files[prepare], from, to);
  return changed;
}
function emittedLayout(source, name, known = {}) {
  const body = source.match(new RegExp(`struct ${name}\\s*\\{([^}]*)\\}`))?.[1];
  assert.ok(body, `missing ${name}`);
  const types = {vec3f:{size:12, alignment:16}, f32:{size:4, alignment:4},
    u32:{size:4, alignment:4}, ...known};
  const align = (n, a) => Math.ceil(n / a) * a;
  let size = 0, alignment = 1;
  const members = [];
  for (const match of body.matchAll(/(\w+)\s*:\s*(array<\w+,\s*\d+>|\w+)/g)) {
    const array = match[2].match(/^array<(\w+),\s*(\d+)>$/);
    const element = types[array ? array[1] : match[2]];
    assert.ok(element, `unknown field type ${match[2]}`);
    const bytes = array ? align(element.size, element.alignment) * Number(array[2]) : element.size;
    size = align(size, element.alignment);
    members.push({name:match[1], offset:size});
    size += bytes;
    alignment = Math.max(alignment, element.alignment);
  }
  return {size:align(size, alignment), alignment, members};
}

test('real-source assembly preserves input and describes aligned 464B records and 32B slots', () => {
  assert.equal(base.manifest.bytesPerPixel, 16);
  assert.doesNotMatch(base.files[prepare], /struct DirectSkyQuery/);
  assert.equal(graph.manifest.bytesPerPixel, 464);
  assert.deepEqual(graph.manifest.tileABI, base.manifest.tileABI);
  const layouts = graph.manifest.layouts;
  assert.equal(layouts.DirectSkyQuery.stride, 32);
  assert.equal(layouts.DirectCompactPixel.stride, 464);
  assert.deepEqual(Array.from(layouts.DirectSkyQuery.members, m => m.offset), [0,12,16,28]);
  assert.deepEqual(Array.from(layouts.DirectCompactPixel.members, m => m.offset),
    [0,12,16,20,24,28,32,36,48]);
  assert.equal(48 + 13 * 32, 464);
  for (const source of Object.values(graph.files)) {
    assert.match(source, /origin: vec3f, root: f32,\s+position: vec3f, state: u32/);
    assert.match(source, /skyQueries: array<DirectSkyQuery, 13>/);
    const query = emittedLayout(source, 'DirectSkyQuery');
    const pixel = emittedLayout(source, 'DirectCompactPixel', {DirectSkyQuery:query});
    assert.equal(query.size, 32);
    assert.equal(pixel.size, 464);
    assert.deepEqual(query.members, Array.from(layouts.DirectSkyQuery.members, ({name,offset}) => ({name,offset})));
    assert.deepEqual(pixel.members, Array.from(layouts.DirectCompactPixel.members, ({name,offset}) => ({name,offset})));
  }
  for (const example of graph.manifest.memoryExamples)
    assert.equal(example.bytes, example.width * example.height * 464);
  assert.deepEqual(Array.from(graph.manifest.stageCatalog, s => s.workgroupsZ), [1,1,1,13,1,1,1,1,1]);
  assert.deepEqual(Object.keys(graph.files), Array.from(graph.manifest.stageCatalog, s => s.file));
});

test('view and Sun share one identical kernel with exactly one canonical body function', () => {
  const view = graph.files['direct-sky-view-body.wgsl'];
  const sun = graph.files['direct-sky-sun-body.wgsl'];
  assert.equal(view, sun);
  assert.equal(range(view, 'intersectGravityBody'), range(base.files[prepare], 'intersectGravityBody'));
  assert.equal([...view.matchAll(/\bfn intersectGravityBody\s*\(/g)].length, 1);
  const main = range(view, 'directMain');
  assert.equal([...main.matchAll(/\bintersectGravityBody\s*\(/g)].length, 1);
  assert.match(main, /phase == 0u/);
  assert.match(main, /lane != 0u.*skyViewReady != 1u/);
  assert.match(main, /phase == 1u/);
  assert.match(main, /lane >= 13u.*skyQueries\[lane\].state != 1u/);
  assert.match(main, /select\(4u, 2u, abs\(root\) <= 3\.402823e38\)/);
});

test('local, both solar stages and compose are byte-identical except record declarations', () => {
  const strip = source => source.replace(/struct DirectSkyQuery\s*\{[^}]*\}\s*/g, '')
    .replace(/struct DirectCompactPixel\s*\{[^}]*\}/g, 'struct DirectCompactPixel {}');
  for (const file of ['direct-lighting.wgsl', 'direct-solar-visibility.wgsl',
    'direct-solar-lighting.wgsl', 'direct-compose.wgsl']) {
    assert.equal(strip(graph.files[file]), strip(base.files[file]), file);
  }
});

test('prepare, Sun preparation and resolve have no reachable body intersection', () => {
  const selector = h.window.EngineWgslModuleSelector;
  for (const file of [prepare, sunPrepare, resolve]) {
    const closure = selector.selectStageModuleSource(graph.files[file], 'directMain');
    assert.doesNotMatch(selector.maskStageComments(closure), /\bintersectGravityBody\s*\(/, file);
  }
});

test('init resets completion and preserves radius<=1 biased view fallback', () => {
  const main = fn(prepare, 'directMain');
  assert.match(main, /let skyRequested = select\(0u, 1u, hit.t < 0.0\)/);
  assert.match(main, /skyRequested == 1u && uGravityBodyRadius\(\) <= 1.0/);
  assert.match(main, /-1.0, select\(2u, 1u, viewPending\), 0u, skyRequested, 0u, 0u, array<DirectSkyQuery, 13>\(\)/);
  assert.doesNotMatch(main, /\blet active\b/);
  assert.match(main, /skyQueries\[0\].origin = uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS/);
  assert.ok(main.indexOf('DirectCompactPixel(color, 1.0,') < main.indexOf('if (viewPending)'));
});

test('explicit Sun slots, masks and recomputed up preserve the camera double bias', () => {
  const main = fn(sunPrepare, 'directMain');
  const store = fn(sunPrepare, 'directSkyStoreSolar');
  assert.match(main, /directSkyStoreSolar\(recordIndex, 0u, uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS\)/);
  assert.match(store, /let up = normalize\(pos - uBodyCenter\(\)\)/);
  assert.match(store, /pos \+ up \* SURFACE_RAY_BIAS, 0.0, pos, 1u/);
  const scatter = fn(sunPrepare, 'directSkyPrepareScatter');
  assert.match(scatter, /let samplePos = uCamPos\(\) \+ rd \* \(pathStart \+ path \* fi\)/);
  assert.match(scatter, /directSkyStoreSolar\(index, u32\(i\) \+ 1u, samplePos\)/);
  assert.match(scatter, /skyExpected \|= 8190u/);
  assert.match(main, /skyExpected = 1u/);
  assert.match(fn(resolve, 'getPrimarySkyColorFromProMiss'), /scaleHeightForSun, 0u\)/);
  assert.match(fn(resolve, 'integrateAtmosphereSegment'), /scaleHeight, u32\(i\) \+ 1u\)/);
});

test('Atmos=.5 skips camera slot but still prepares scatter; segment exits remain canonical', () => {
  const main = fn(sunPrepare, 'directMain');
  assert.match(main, /if \(u.atmosphereParams.z > 0.5\) \{[^}]*skyExpected = 1u;\s*\}\s*directSkyPrepareScatter/s);
  const scatter = fn(sunPrepare, 'directSkyPrepareScatter');
  assert.match(scatter, /if \(u.atmosphereParams.z < 0.5\)/);
  const canonical = range(base.files[prepare], 'integrateAtmosphereSegment');
  const prefix = source => source.slice(source.indexOf('{') + 1, source.indexOf('  let betaR ='));
  const clip = /  if \(traceBody\) \{\s*let bodyHit = intersectGravityBody\([^\n]+\);\s*if \(bodyHit > 0.0\) \{\s*pathEnd = min\(pathEnd, bodyHit\);\s*\}\s*\}\s*/;
  const expected = prefix(canonical).replace(clip, '').replaceAll('return vec4f(0.0);', 'return;');
  const actual = scatter.slice(scatter.indexOf('{') + 1, scatter.indexOf('  for (var i'));
  assert.equal(compact(actual), compact(expected));
  assert.match(scatter, /pathEnd <= pathStart/);
  assert.match(scatter, /path <= 0.0001/);
});

test('readiness, phase, error and exact consumed masks reject incomplete query use', () => {
  const sun = fn(sunPrepare, 'directMain');
  assert.match(sun, /skyPhase != 0u \|\| directStageRecords\[recordIndex\].skyViewReady != 2u/);
  assert.match(sun, /skyViewReady != 2u/);
  assert.match(sun, /skyPhase = 1u/);
  assert.match(sun, /skyExpected = 0u/);
  assert.match(sun, /skyQueries\[i\] = DirectSkyQuery\(\)/);
  const optical = fn(resolve, 'opticalDepthToSun');
  for (const pattern of [/slot >= 13u/, /skyExpected & bit\) == 0u/, /query.state != 2u/,
    /skyQueries\[slot\].state = 3u/, /directSkyConsumed \|= bit/]) assert.match(optical, pattern);
  const main = fn(resolve, 'directMain');
  assert.match(main, /skyPhase != 1u \|\| directStageRecords\[recordIndex\].skyViewReady != 2u/);
  assert.match(main, /skyError != 0u/);
  assert.match(main, /directSkyConsumed = 0u/);
  assert.match(main, /directSkyConsumed != directStageRecords\[recordIndex\].skyExpected/);
  assert.match(main, /select\(color, vec3f\(0.0\), directStageRecords\[recordIndex\].skyError != 0u\)/);
  assert.match(main, /skyPhase = 2u/);
});

test('cached optical tail and ordered density/scattering integral remain canonical', () => {
  const canonicalOptical = range(base.files[prepare], 'opticalDepthToSun');
  const optical = fn(resolve, 'opticalDepthToSun');
  assert.equal(optical.slice(optical.indexOf('  if (blocked > 0.0)')),
    canonicalOptical.slice(canonicalOptical.indexOf('  if (blocked > 0.0)')));
  const canonicalAtmosphere = range(base.files[prepare], 'integrateAtmosphereSegment');
  const atmosphere = fn(resolve, 'integrateAtmosphereSegment');
  assert.equal(atmosphere.slice(atmosphere.indexOf('  let betaR =')),
    replaceOnce(canonicalAtmosphere.slice(canonicalAtmosphere.indexOf('  let betaR =')),
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
      'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, u32(i) + 1u)'));
});

test('sky composition and no-cloud stub remain canonical beyond the two cache substitutions', () => {
  const canonical = range(base.files[prepare], 'getPrimarySkyColorFromProMiss');
  const view = `  var bodyBlockRay = -1.0;
  if (uGravityBodyRadius() <= 1.0) {
    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  }`;
  const expected = replaceOnce(replaceOnce(canonical, view,
    '  let bodyBlockRay = directStageRecords[directSkyRecord].skyViewRoot;'),
    'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)',
    'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, 0u)');
  assert.equal(fn(resolve, 'getPrimarySkyColorFromProMiss'), expected);
  assert.equal(fn(resolve, 'integrateClouds'), range(base.files[prepare], 'integrateClouds'));
});

test('wet, cloud, deferred, noncompact, optical and repeated graphs reject', () => {
  for (const manifest of [{primaryWater:true}, {bytesPerPixel:816}, {recordType:'Other'},
    {apertureSampleABI:{}}, {tileABI:{bytes:32}}])
    assert.throws(() => create({...base, manifest:{...base.manifest, ...manifest}}));
  assert.throws(() => create(graph));
  assert.throws(() => create(h.manifest.buildDirectTransportWGSL(h.ray, {...params, primarySkyDeferred:true})));
  const cloud = range(base.files[prepare], 'integrateClouds');
  assert.throws(() => create(mutatePrepare(cloud, cloud.replace('vec4f(0.0)', 'vec4f(1.0)'))), /cloud/);
});

test('audited root-call source drift rejects instead of silently transforming', () => {
  assert.throws(() => create(mutatePrepare(
    'let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);',
    'let blocked = intersectGravityBody(pos, sunDir);')), /boundary/);
});

test('canonical scatter sampling drift rejects instead of diverging from hardcoded gather', () => {
  for (const [before, after] of [
    ['let fi = (f32(i) + 0.5) / 12.0;', 'let fi = (f32(i) + 0.25) / 12.0;'],
    ['for (var i = 0; i < 12; i = i + 1)', 'for (var i = 0; i < 11; i = i + 1)'],
    ['let samplePos = uCamPos() + rd * (pathStart + path * fi);',
      'let samplePos = uCamPos() + rd * (pathStart + path * fi + 0.01);'],
  ]) assert.throws(() => create(mutatePrepare(before, after)), /boundary|policy|sample|scatter/i);
});

test('camera enable, view fallback and primary miss branch drift reject', () => {
  const sky = range(base.files[prepare], 'getPrimarySkyColorFromProMiss');
  for (const [before, after] of [
    ['if (u.atmosphereParams.z > 0.5)', 'if (u.atmosphereParams.z >= 0.5)'],
    ['if (u.atmosphereParams.z < 0.5)', 'if (u.atmosphereParams.z <= 0.5)'],
    ['if (uGravityBodyRadius() <= 1.0)', 'if (uGravityBodyRadius() < 1.0)'],
  ]) {
    // There are two >0.5 predicates; mutate the optical one, not the glow one.
    const changed = before.includes('> 0.5') ? sky.replace(
      'var sunViewTransmittance = vec3f(1.0);\n  ' + before,
      'var sunViewTransmittance = vec3f(1.0);\n  ' + after) : replaceOnce(sky, before, after);
    assert.notEqual(changed, sky);
    assert.throws(() => create(mutatePrepare(sky, changed)), /boundary|policy/);
  }
  assert.throws(() => create(mutatePrepare(
    'if (hit.t < 0.0) { color = getPrimarySkyColorFromProMiss(rd); }',
    'if (hit.t <= 0.0) { color = getPrimarySkyColorFromProMiss(rd); }')), /boundary/);
});

for (const [label, before, after] of [
  ['Sun direction', 'let sunDir = normalize(u.sunDirIntensity.xyz);',
    'let sunDir = -normalize(u.sunDirIntensity.xyz);'],
  ['camera up', 'let localUp = normalize(uCamPos() - uBodyCenter());',
    'let localUp = normalize(uCamPos() - uBodyCenter() + vec3f(1.0, 0.0, 0.0));'],
]) test(`${label} source drift rejects rather than using mismatched cached roots`, () => {
  const sky = range(base.files[prepare], 'getPrimarySkyColorFromProMiss');
  const changed = replaceOnce(sky, before, after);
  assert.throws(() => create(mutatePrepare(sky, changed)), /boundary|policy|direction|origin/i);
});
