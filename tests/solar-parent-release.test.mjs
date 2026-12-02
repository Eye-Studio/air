import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const h = await loadRayTransport('specular');
const solar = 'specular-solar-lighting.wgsl';
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true };
const build = params => h.manifest.buildSpecularTransportWGSL(h.ray, params);
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

// Literal measured pre-wrap helper; portable tests never load a local capture.
const historicalWrap = `fn globalReliefWrapX(cx: i32, width: i32) -> i32 {
  // Keep remainder operands nonnegative on every backend, including at ix=-1.
  // -1-cx also stays representable when cx is the minimum signed integer.
  if (cx < 0) { return width - 1 - ((-1 - cx) % width); }
  return cx % width;
}`;
const wrapFastPath = `  // Most filtered neighbors are already in range or cross one longitude seam.
  if (width > 0) {
    if (cx >= 0) {
      if (cx < width) { return cx; }
      let next = cx - width;
      if (next < width) { return next; }
    } else if (cx >= -width) {
      return cx + width;
    }
  }
`;
const fusedSky = `  var sky = false;
  if (waterMode) {
    sky = leaf.status == f32(WATER_SEC_SKY);
  } else {
    sky = leaf.hit.t < 0.0;
  }
  if (sky) {
    let skyColor = getSkyColor(leaf.rd);
    if (waterMode) { return skyColor * waterAttenuation(leaf.waterPath); }
    return skyColor;
  }
`;
function once(source, anchor, replacement) {
  assert.equal(source.split(anchor).length, 2, `Unique audited anchor: ${anchor}`);
  return source.replace(anchor, replacement);
}
function undoAcceptedWrapAndFusion(source) {
  const range = h.builder.functionRange;
  const wrap = range(source, 'globalReliefWrapX');
  assert.equal(wrap.text, historicalWrap.replace('{\n', '{\n' + wrapFastPath));
  source = source.slice(0, wrap.start) + historicalWrap + source.slice(wrap.end);
  const leaf = range(source, 'specularSolarLight');
  assert.equal((leaf.text.match(/getSkyColor\(/g) || []).length, 1);
  let historical = once(leaf.text, fusedSky, '');
  historical = once(historical, '  if (waterMode) {\n', `  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
`);
  historical = once(historical, '  } else {\n', `  } else {
    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
`);
  const canonical = range(h.result.helpersWGSL, 'specularLightLeaf').text
    .replace('fn specularLightLeaf(', 'fn specularSolarLight(')
    .replace('shadeInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows)',
      'shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows, leaf.color)');
  assert.equal(historical, canonical, 'Undoing only fusion restores the canonical unsplit leaf policy');
  return source.slice(0, leaf.start) + historical + source.slice(leaf.end);
}

function undoLaterSharedPrelude(source) {
  // Exact selected-source deltas from 4c6b8f30f and a3d118fbb, including selector padding.
  return once(once(source,
    '  // left, right, down, up eye tangents (presentation EyeProjection order); all zero => legacy symmetric uFov().\n'
    + '  eyeProjectionTangents: vec4f,\n', ''),
    'const OVERVIEW_PARENT_GRAZING_INCIDENCE_MIN: f32 = 0.04;\n'
    + 'const OVERVIEW_PARENT_GRAZING_FOOTPRINT_SCALE_MAX: f32 = 64.0;\n', '')
    .replace(/(fn uCamUp\(\) -> vec3f \{ return normalize\(u\.cameraUp\.xyz\); \}\n{6})\n(?=fn makeHit\()/, '$1')
    .replace(/(\n}\n{11})\n{2}(?=@group\(1\) @binding\(0\) var gbufHit0:)/, '$1')
    .replace(/(\n}\n{9})\n{3}(?=fn sampleNightTexture\()/, '$1');
}

test('release Solar matches measured source after reversing reviewed deltas, with no other stage changes', () => {
  const hashes = ['51cf5cc9c2101a68d395c1f82bdc67b8ec24c02d46e76640d2ce3fd22950565b',
    'eb35bd5a32fdc8a0417296fcb0bace1962891526902ea7b02ce2555dd9bebbdc'];
  for (const lineLighting of [false, true]) {
    const params = { ...base, lineLighting }, original = build(params);
    const changed = build({ ...params, solarParentDirectionalBounds: true });
    const historical = undoLaterSharedPrelude(undoAcceptedWrapAndFusion(changed.files[solar]));
    assert.equal(createHash('sha256').update(historical).digest('hex'), hashes[Number(lineLighting)]);
    assert.deepEqual(changed.manifest, original.manifest);
    assert.deepEqual(Object.keys(changed.files), Object.keys(original.files));
    for (const file of Object.keys(original.files)) {
      if (file !== solar) assert.equal(changed.files[file], original.files[file], file);
    }
    assert.doesNotMatch(original.files[solar], /fn parentERPDirectionalTrace\(/);
    assert.match(changed.files[solar], /fn parentERPDirectionalTrace\(/);
  }
});

test('disabled preserves prior source; wet, cloudy and non-world use cannot lose features', () => {
  for (const extra of [{}, { primaryWater: true }, { cloudTransport: true },
    { globalRelief: false, worldGeometry: false, reliefDirectionalBounds: false }]) {
    const params = { ...base, ...extra };
    assert.deepEqual(build(params), build({ ...params, solarParentDirectionalBounds: false }));
    if (Object.keys(extra).length) assert.throws(() => build({ ...params, solarParentDirectionalBounds: true }),
      /Solar parent bounds require|world relief geometry/);
  }
});

test('ordinary owner snapshots eligibility and forwards only clear-bank capability', () => {
  const pro = read('rhi/webgpu-pro-pipelines.js');
  const start = pro.indexOf('    const { reliefDirectionalBounds =');
  const end = pro.indexOf('    if (typeof proPrimarySkyMiss', start);
  const capture = new Function('options', 'globalRelief', 'worldGeometry', 'primaryWater',
    pro.slice(start, end) + '\nreturn () => solarParentDirectionalBounds;');
  for (const globalRelief of [false, true]) for (const worldGeometry of [false, true]) for (const primaryWater of [false, true]) {
    const options = {}, get = capture(options, globalRelief, worldGeometry, primaryWater);
    const expected = globalRelief && worldGeometry && !primaryWater;
    assert.equal(get(), expected);
    options.solarParentDirectionalBounds = !expected;
    assert.equal(get(), expected);
    assert.equal(capture({ solarParentDirectionalBounds: false }, globalRelief, worldGeometry, primaryWater)(), false);
  }
  for (const value of [null, 0, 1, 'true']) assert.throws(() => capture({ solarParentDirectionalBounds: value }, true, true, false), /Solar parent relief/);
  assert.throws(() => capture({ reliefDirectionalBounds: false, solarParentDirectionalBounds: true }, true, true, false), /Solar parent relief/);
  assert.match(pro, /solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false/);
});
