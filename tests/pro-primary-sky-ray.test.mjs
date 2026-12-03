import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const fn = (source, name) => builder.functionRange(source, name).text;
const options = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  globalRelief: true, cloudTransport: false, proPrimarySkyMiss: true };
const legacy = ray.createRaySkyWGSL();
const footprint = ray.createRaySkyWGSL({ primarySkyFootprint: true });
const legacyMiss = ray.createRaySkyWGSL({ proPrimarySkyMiss: true });
const selected = ray.createRaySkyWGSL({ proPrimarySkyMiss: true, primarySkyFootprint: true });
const direct = manifest.buildRayPassWGSL(ray, 'direct', options);
const full = builder.generateDirectContinuations(direct, { primaryWater: false });
const compact = manifest.buildDirectTransportWGSL(ray, options);
const helper = 'getPrimarySkyColorFromProMiss';
const signature = 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32, stratifyUv: vec2f) -> vec3f {';
const footprintSignature = signature;
const legacySignature = 'fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {';
const query = '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';

test('actual browser RHI defaults admit only scalar world topology, retaining explicit QA control', () => {
  const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const args = source.match(/async function createWebGPURHI\(canvas, \{([\s\S]*?)\}\) \{/)[1];
  const resolve = new Function('options', `const {${args}} = options; return proPrimarySkyMiss;`);
  assert.equal(resolve({}), true);
  for (const worldGeometry of [true, false]) for (const cooperativeAtmosphere of [true, false]) {
    assert.equal(resolve({ worldGeometry, cooperativeAtmosphere }), worldGeometry && !cooperativeAtmosphere);
    assert.equal(resolve({ worldGeometry, cooperativeAtmosphere, proPrimarySkyMiss: false }), false);
  }
  assert.equal(resolve({ worldGeometry: true, proPrimarySkyMiss: true }), true);
  const pipelines = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  assert.match(pipelines, /proPrimarySkyMiss = worldGeometry === true && cooperativeAtmosphere === false/);
  assert.match(source, /typeof proPrimarySkyMiss !== 'boolean' \|\| proPrimarySkyMiss && cooperativeAtmosphere/);
});

test('default and explicit false preserve the reviewed complete legacy sky source', () => {
  assert.equal(ray.createRaySkyWGSL({ proPrimarySkyMiss: false }), legacy);
  assert.equal(createHash('sha256').update(legacy).digest('hex'),
    '950badab4ee4aa874a81dd7128857ae4e194133738249cc95b95ba1a5fe5d7e4');
  assert.equal(createHash('sha256').update(footprint).digest('hex'),
    '4f759d73c3d8fd62889606177eb36004e065d7d6397dc43bd11de8b6513f62ae');
  assert.ok(selected.startsWith(footprint));
  for (const name of ['getSkyColorInternal', 'getSkyColor', 'getPrimarySkyColor',
    'getPrimarySkyColorAt', 'getDiffuseSkyColor', 'atmosphereVolumeToSurface']) {
    assert.equal(fn(selected, name), fn(footprint, name));
  }
  assert.match(fn(footprint, 'getSkyColor'), /getSkyColorInternal\(rd, 0\.0, vec2f\(0\.0\)\)/);
  assert.match(fn(footprint, 'getSkyColorInternal'), /integratePrimarySkyClouds\(rd, stratifyUv, -1\.0\)/);
  assert.match(fn(legacy, 'getSkyColorInternal'), /integrateClouds\(rd, -1\.0\)/);
  assert.throws(() => ray.createRaySkyWGSL({ proPrimarySkyMiss: 1 }), /boolean/);
  assert.ok(legacyMiss.startsWith(legacy));
  assert.doesNotMatch(legacyMiss, /integratePrimarySkyClouds\(rd, stratifyUv/);
  assert.match(legacyMiss, /fn getPrimarySkyColorFromProMiss\(/);
});

test('legacy MISS without footprint clones legacy internal signature and cloud path', () => {
  const canonical = fn(legacy, 'getSkyColorInternal');
  assert.equal(canonical.split(query).length, 2);
  const expected = canonical.replace(legacySignature,
    `fn ${helper}(rd: vec3f) -> vec3f {\n  let allowClouds = 1.0;`)
    .replace(query, '  var bodyBlockRay = -1.0;\n  if (uGravityBodyRadius() <= 1.0) {\n    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);\n  }');
  assert.equal(fn(legacyMiss, helper), expected);
  assert.match(fn(legacyMiss, helper), /integrateClouds\(rd, -1\.0\)/);
});

test('selected helper derives exactly canonical math except the certified query and guard', () => {
  const footprintCanonical = fn(footprint, 'getSkyColorInternal');
  assert.equal(footprintCanonical.split(query).length, 2);
  const footprintExpected = footprintCanonical.replace(footprintSignature,
    `fn ${helper}(rd: vec3f) -> vec3f {\n  let allowClouds = 1.0;\n  let stratifyUv = cloudPrimaryStratifyUvFromRay(rd);`)
    .replace(query, '  var bodyBlockRay = -1.0;\n  if (uGravityBodyRadius() <= 1.0) {\n    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);\n  }');
  assert.equal(fn(selected, helper), footprintExpected);
  assert.match(fn(selected, helper), /if \(uGravityBodyRadius\(\) <= 1\.0\) \{\s*bodyBlockRay = intersectGravityBody\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, rd\);\s*\}/);
  assert.doesNotMatch(fn(selected, helper), /getPrimarySkyColor\(/);
  assert.equal(fn(selected, helper).split('intersectGravityBody(').length, 2);
  assert.match(fn(selected, helper), /integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
  const directCloudOn = manifest.buildRayPassWGSL(ray, 'direct', { ...options, cloudTransport: true });
  assert.equal(fn(directCloudOn, helper), footprintExpected,
    'manifest skyOptions selects footprint helper when cloudTransport=true');
  const legacyCanonical = fn(legacy, 'getSkyColorInternal');
  assert.equal(legacyCanonical.split(query).length, 2);
  const legacyExpected = legacyCanonical.replace(legacySignature,
    `fn ${helper}(rd: vec3f) -> vec3f {\n  let allowClouds = 1.0;`)
    .replace(query, '  var bodyBlockRay = -1.0;\n  if (uGravityBodyRadius() <= 1.0) {\n    bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);\n  }');
  assert.equal(fn(direct, helper), legacyExpected,
    'manifest skyOptions selects legacy helper when cloudTransport=false');
  const off = manifest.buildRayPassWGSL(ray, 'direct', { ...options, proPrimarySkyMiss: false });
  assert.doesNotMatch(off, /getPrimarySkyColorFromProMiss/);
});

test('actual full and compact prepare calls are owned only by primary MISS branches', () => {
  const prepare = fn(full.files['direct-prepare.wgsl'], 'directStagePrepare');
  assert.match(prepare, /if \(hit\.t < 0\.0\) \{\s*pixel\.base\.modeSky = 1\.0;\s*pixel\.base\.preparedColor = getPrimarySkyColorFromProMiss\(rd\);\s*return pixel;\s*\}/);
  const main = fn(compact.files['direct-prepare.wgsl'], 'directMain');
  assert.match(main, /if \(hit\.t < 0\.0\) \{ color = getPrimarySkyColorFromProMiss\(rd\); \}/);
  for (const body of [prepare, main]) assert.equal(body.split(`${helper}(rd)`).length, 2);
  const baseline = builder.generateDirectContinuations(
    manifest.buildRayPassWGSL(ray, 'direct', { ...options, proPrimarySkyMiss: false }),
    { primaryWater: false });
  assert.match(fn(baseline.files['direct-prepare.wgsl'], 'directStagePrepare'), /preparedColor = getPrimarySkyColor\(rd\)/);
});

test('trace and both prepares use identical coverage/stereo UV and lens-zero camera rays', () => {
  const trace = manifest.buildRayPassWGSL(ray, 'trace', options);
  for (const [source, name] of [[trace, 'traceMain'],
    [full.files['direct-prepare.wgsl'], 'directMain'],
    [compact.files['direct-prepare.wgsl'], 'directMain']]) {
    const body = fn(source, name);
    if (source === compact.files['direct-prepare.wgsl']) {
      assert.ok(body.includes('let pixel = glassTilePixel(gid);'));
      assert.match(fn(source, 'glassTilePixel'),
        /return proPixelCoord\(vec3u\(gid\.xy \+ glassTile\.origin, 0u\)\);/);
    } else assert.ok(body.includes('let pixel = proPixelCoord(gid);'));
    for (const line of ['let dims = textureDimensions(gbufHit0);', 'let baseUv = proScreenUv(pixel, dims);',
      'let camPos = uCamPos();', 'let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);']) {
      assert.ok(body.includes(line), `${name}: ${line}`);
    }
    assert.equal(fn(source, 'proScreenUv'), fn(trace, 'proScreenUv'));
    assert.equal(fn(source, 'proCameraRay'), fn(trace, 'proCameraRay'));
  }
  assert.match(fn(trace, 'traceMain'), /let hit = traceScene\(camPos, rd\);\s*storePrimaryHit\(pixel, hit\)/);
  const uv = fn(trace, 'proScreenUv');
  assert.match(uv, /frag\.x = frag\.x - uEyeOffsetX\(\)/);
  assert.match(uv, /coverageSampleFramebufferOffset\(u\.orbitalDetail\.w\)/);
  assert.match(fn(trace, 'proCameraRay'), /if \(dofOn > 0\.5 && uAperture\(\) > 0\.0001\)/);
});

test('scene trace promotes positive body roots above radius one before water replacement', () => {
  const scene = ray.createRaySceneWGSL();
  const opaque = fn(scene, 'traceOpaqueSceneResult');
  assert.match(opaque, /let bodyHit = intersectGravityBodyHit\(ro, rd\);\s*let tBody = bodyHit\.t;/);
  assert.match(opaque, /if \(tBody > 0\.0 && uGravityBodyRadius\(\) > 1\.0 && \(hit\.t < 0\.0 \|\| tBody < hit\.t\)\) \{/);
  assert.match(opaque, /hit\.t = tBody;/);
  assert.match(fn(scene, 'traceSceneResult'), /if \(water\.x > 0\.0 && \(hit\.t < 0\.0 \|\| water\.x < hit\.t\)\) \{/);
  assert.match(fn(scene, 'traceSceneResult'), /hit\.t = water\.x;/);
});

test('secondary, lens, monolithic and deferred atmosphere retain legacy sky ownership', () => {
  assert.match(fn(direct, 'directMain'), /lit = getPrimarySkyColor\(rd\)/);
  assert.doesNotMatch(fn(direct, 'directMain'), /getPrimarySkyColorFromProMiss/);
  for (const name of ['directLightLeaf']) {
    const body = fn(full.files['direct-lighting.wgsl'], name);
    assert.match(body, /getSkyColor\(leaf\.rd\)/);
    assert.doesNotMatch(body, /getPrimarySkyColorFromProMiss/);
  }
  const mono = manifest.buildRayPassWGSL(ray, 'monolithic', options);
  assert.doesNotMatch(mono, /getPrimarySkyColorFromProMiss/);
  const atmos = manifest.buildRayPassWGSL(ray, 'atmosphere', { ...options, primarySkyDeferred: true });
  assert.match(fn(atmos, 'atmosphereMain'), /if \(hit\.t < 0\.0\) \{ color = quantizeToF16\(getPrimarySkyColor\(rd\)\); \}/);
  assert.doesNotMatch(fn(atmos, 'atmosphereMain'), /getPrimarySkyColorFromProMiss/);
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'direct',
    { ...options, cooperativeAtmosphere: true }), /scalar primary ownership/);
});

test('opt-in changes only Direct source, preserving all other standalone and transport cache inputs', () => {
  for (const pruneStageFunctions of [true, false]) {
    const on = { ...options, pruneStageFunctions };
    const off = { ...on, proPrimarySkyMiss: false };
    for (const { id, status } of manifest.listRayPasses()) {
      if (status !== 'active') continue;
      const selectedSource = manifest.buildRayPassWGSL(ray, id, on);
      const baselineSource = manifest.buildRayPassWGSL(ray, id, off);
      if (id === 'direct') {
        assert.notEqual(selectedSource, baselineSource, 'Direct must select the helper');
        assert.match(selectedSource, /fn getPrimarySkyColorFromProMiss\(/);
      } else {
        assert.equal(selectedSource, baselineSource, `${id}: exact ON/OFF source equality`);
        assert.doesNotMatch(selectedSource, /getPrimarySkyColorFromProMiss/);
      }
    }
    for (const primaryWater of [false, true]) {
      for (const name of ['buildGlassTransportWGSL', 'buildSpecularTransportWGSL', 'buildGlossyTransportWGSL']) {
        const selectedGraph = manifest[name](ray, { ...on, primaryWater });
        const baselineGraph = manifest[name](ray, { ...off, primaryWater });
        assert.equal(JSON.stringify(selectedGraph), JSON.stringify(baselineGraph),
          `${name}: exact ON/OFF graph equality (water=${primaryWater}, prune=${pruneStageFunctions})`);
      }
      assert.notEqual(JSON.stringify(manifest.buildDirectTransportWGSL(ray, { ...on, primaryWater })),
        JSON.stringify(manifest.buildDirectTransportWGSL(ray, { ...off, primaryWater })),
        `Direct graph must differ (water=${primaryWater}, prune=${pruneStageFunctions})`);
    }
  }
});

test('actual selected trace and full/compact Direct stages validate through Naga, not GPU execution', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  const modules = [['trace', manifest.buildRayPassWGSL(ray, 'trace', options)],
    ...Object.entries(full.files).map(([name, source]) => [`full/${name}`, source]),
    ...Object.entries(compact.files).map(([name, source]) => [`compact/${name}`, source])];
  for (const [name, source] of modules) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: source, encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024,
    });
    assert.equal(result.status, 0, `${name}: ${result.error || result.stderr || result.stdout}`);
  }
});
