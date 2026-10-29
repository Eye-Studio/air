import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { builder, ray, manifest, window, lightingBuilder } = await loadRayTransport('direct');
const { extend, STAGES } = window.EngineDirectSkyWavefront;
const params = { maxSpheres: 1, worldGeometry: true, primaryWater: false,
  skyFrame: false, cloudTransport: false, pruneStageFunctions: false };
const input = (options = {}) => {
  const source = manifest.buildRayPassWGSL(ray, 'direct', { ...params, ...options });
  const tiled = builder.createTiledDirectTransport(builder.generateDirectContinuations(source, { primaryWater: false }));
  return builder.compactOpaqueDirectTransport(lightingBuilder.splitSolarVisibility(
    lightingBuilder.splitLightingStage(tiled, 'direct'), 'direct'));
};
const fn = (source, name = 'directMain') => builder.functionRange(source, name).text;
const main = (graph, phase) => fn(graph.files[`direct-${phase}.wgsl`]);

test('immutable eight-stage extension has exact 128B layout and independent Z12 dispatch', () => {
  const original = input(), snapshot = JSON.stringify(original), graph = extend(original, ray);
  assert.equal(JSON.stringify(original), snapshot);
  assert.equal(graph.manifest.bytesPerPixel, 128);
  const layout = graph.manifest.layouts.DirectCompactPixel;
  assert.equal(layout.stride, 128);
  assert.deepEqual(Object.fromEntries(layout.members.map(m => [m.name, m.offset])), {
    color: 0, solarVisibility: 12, skyDirection: 16, skyBodyDistance: 28, skyPath: 32, skySolarDepth: 40,
    skyVisibility: 96, skySolarTransmittance: 112,
  });
  assert.deepEqual(Array.from(STAGES, s => [s.id, s.file, s.readonly, s.workgroupsZ]), [
    ['directSkySetup', 'direct-sky-setup.wgsl', false, 1],
    ['directSkySamples', 'direct-sky-samples.wgsl', false, 12],
    ['directSkyCompose', 'direct-sky-compose.wgsl', false, 1],
    ['directPrepare', 'direct-prepare.wgsl', false, 1],
    ['directLighting', 'direct-lighting.wgsl', false, 1],
    ['directSolarVisibility', 'direct-solar-visibility.wgsl', false, 1],
    ['directSolarLighting', 'direct-solar-lighting.wgsl', false, 1],
    ['directCompose', 'direct-compose.wgsl', true, 1],
  ]);
  assert.deepEqual(Object.keys(graph.files), Array.from(STAGES, s => s.file));
  assert.deepEqual(Array.from(graph.manifest.stages), Object.keys(graph.files));
  assert.equal(graph.manifest.dispatchWorkgroupsZ.skySamples, 12);
  assert.deepEqual(Array.from(graph.manifest.stageOrder), ['skySetup', 'skySamples', 'skyCompose',
    'prepare', 'lighting', 'solarVisibility', 'solarLighting', 'compose']);
  assert.deepEqual(graph.manifest.tileABI, original.manifest.tileABI);
  for (const example of graph.manifest.memoryExamples) assert.equal(example.bytes, example.width * example.height * 128);
  for (const [i, source] of Object.values(graph.files).entries()) {
    assert.match(source, /@compute @workgroup_size\(8, 8\)\nfn directMain\(/);
    assert.equal((source.match(/@group\(2\) @binding\(0\) var<storage/g) || []).length, 1);
    assert.match(source, new RegExp(`var<storage, ${i === 7 ? 'read' : 'read_write'}> directStageRecords`));
    assert.doesNotMatch(source, /workgroupBarrier|var<workgroup>/);
    assert.doesNotMatch(source, /SkyFrame|skyFrameData|@binding\(19\)/);
  }
});

test('reject wrong topology, deferred/pruned/cached input, incompatible source and duplicate/missing anchors', () => {
  const valid = input();
  for (const bad of [null, {}, { ...valid, manifest: { ...valid.manifest, bytesPerPixel: 816 } },
    { ...valid, manifest: { ...valid.manifest, primaryWater: true } },
    { ...valid, manifest: { ...valid.manifest, primarySkyDeferred: true } },
    { ...valid, manifest: { ...valid.manifest, tileABI: null } },
    { ...valid, files: { ...valid.files, 'direct-prepare.wgsl':
      valid.files['direct-prepare.wgsl'] + '\nstruct SkyFrame { value: vec4f, };' } },
    manifest.buildDirectTransportWGSL(ray, { ...params, pruneStageFunctions: true }), extend(valid, ray)]) {
    assert.throws(() => extend(bad, ray));
  }
  assert.throws(() => extend(valid, ray, { cloudTransport: 1 }), /boolean/);
  const file = 'direct-prepare.wgsl';
  for (const marker of ['  let hit = loadPrimaryHit(pixel);',
    '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);']) {
    for (const replacement of ['', marker + marker]) {
      const bad = { ...valid, files: { ...valid.files, [file]: valid.files[file].replace(marker, replacement) } };
      assert.throws(() => extend(bad, ray), /policy changed|inconsistent|noncanonical/);
    }
  }
  for (const name of ['directSkyWavefrontColor', 'AtmosphereQuadratureParameters', 'skyViewLutQuery', 'atmosphereCooperativeMain']) {
    assert.throws(() => extend({ ...valid, files: { ...valid.files,
      [file]: valid.files[file] + `\nfn ${name}() {}` } }, ray), /collision|incompatible/);
  }
});

test('all new entries inherit exact prepare mapping and pixel/capacity guards before hit/storage reads', () => {
  const original = input(), graph = extend(original, ray);
  const prefix = main(original, 'prepare').split('  var color = vec3f(0.0);')[0];
  for (const phase of ['sky-setup', 'sky-samples', 'sky-compose']) {
    const entry = main(graph, phase);
    assert.ok(entry.startsWith(prefix));
    assert.ok(entry.indexOf('glassTilePixel(gid)') < entry.indexOf('loadPrimaryHit(pixel)'));
    assert.ok(entry.indexOf('arrayLength(&directStageRecords)') < entry.indexOf('loadPrimaryHit(pixel)'));
    assert.ok(entry.indexOf('dims.x') < entry.indexOf('arrayLength(&directStageRecords)'));
  }
  // A host mapping change must propagate, not be reconstructed by the extension.
  const changed = { ...original, files: Object.fromEntries(Object.entries(original.files)
    .map(([name, code]) => [name, code.replace('let recordIndex = glassTileRecordIndex(gid);',
      'let recordIndex = glassTileRecordIndex(gid) + 0u;')])) };
  for (const phase of ['sky-setup', 'sky-samples', 'sky-compose']) {
    assert.match(main(extend(changed, ray), phase), /glassTileRecordIndex\(gid\) \+ 0u/);
  }
});

test('existing five stage math preserved apart from field-level prepare/solar ownership', () => {
  const original = input(), graph = extend(original, ray);
  for (const phase of ['lighting', 'solar-visibility', 'compose']) assert.equal(main(graph, phase), main(original, phase));
  for (const [file, source] of Object.entries(graph.files)) {
    for (const helper of ['shadeLocalInternal', 'shadeSolarVisibility', 'shadeSolarInternal', 'attenuatePrimaryWater']) {
      if (!source.includes(`fn ${helper}(`)) continue;
      const reference = original.files[file] || original.files['direct-prepare.wgsl'];
      assert.equal(fn(source, helper), fn(reference, helper));
    }
  }
  assert.match(main(graph, 'solar-lighting'), /priorColor = directStageRecords\[recordIndex\]\.color/);
  assert.match(main(graph, 'solar-lighting'), /priorVisibility = directStageRecords\[recordIndex\]\.solarVisibility/);
  assert.doesNotMatch(main(graph, 'solar-lighting'), /let prior = directStageRecords/);
});

test('strict misses own staged sky; path-zero and non-misses never read stale samples', () => {
  const graph = extend(input(), ray);
  const setup = main(graph, 'sky-setup'), samples = main(graph, 'sky-samples'), compose = main(graph, 'sky-compose');
  for (const entry of [setup, samples, compose]) assert.match(entry, /if \(!\(hit\.t < 0\.0\)/);
  assert.match(setup, /intersectGravityBody\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, rd\)/);
  assert.match(setup, /skyPath = atmosphereQuadratureRange\(rd, -1\.0, bodyHit\)/);
  assert.match(setup, /skyBodyDistance = bodyHit/);
  assert.doesNotMatch(setup, /skySolarDepth|\.color =|solarVisibility =/);
  assert.match(samples, /gid\.z >= 12u/);
  assert.ok(samples.indexOf('if (!(path.y > 0.0))') < samples.indexOf('skySolarDepth[gid.z]'));
  assert.match(samples, /let fi = \(f32\(gid\.z\) \+ 0\.5\) \/ 12\.0/);
  assert.match(samples, /uCamPos\(\) \+ direction \* \(path.x \+ path.y \* fi\)/);
  assert.match(samples, /skySolarDepth\[gid.z\] = opticalDepthToSun\(pos,/);
  assert.doesNotMatch(compose, /solarVisibility|intersectGravityBody|opticalDepthToSun/);
  const integral = fn(graph.files['direct-sky-compose.wgsl'], 'directSkyWavefrontIntegral');
  assert.ok(integral.indexOf('if (!(path.y > 0.0))') < integral.indexOf('skySolarDepth'));
  assert.match(integral, /for \(var i = 0; i < 12; i = i \+ 1\)/);
  assert.match(integral, /scatter = scatter \+ transView \* optics.sunTransmittance \* optics.segmentScatter \* parameters.irradiance/);
  const resolved = fn(graph.files['direct-sky-compose.wgsl'], 'directSkyWavefrontColor');
  assert.doesNotMatch(resolved, /intersectGravityBody|opticalDepthToSun|integrateAtmosphere|integrateClouds|sunVisibilityFrom/);
  assert.match(resolved, /let bodyBlockRay = bodyDistance/);
  assert.match(resolved, /bodyBlockRay > 0\.0/); // zero distance is not an occluder
  assert.match(resolved, /return stars \+ rawSunDisk \+ orbitalRingSkyGlow/);
  assert.match(resolved, /directStageRecords\[0\].skySolarTransmittance.xyz/);
  assert.match(resolved, /directStageRecords\[0\].skyVisibility.x \* directStageRecords\[0\].skyVisibility.y/);
  assert.match(setup, /if \(gid.x == 0u && gid.y == 0u && gid.z == 0u\)/);
  assert.ok(setup.indexOf('skySolarTransmittance =') < setup.indexOf('if (!(hit.t < 0.0))'));
  assert.match(setup, /skyVisibility = vec4f\(cameraVisibility, sceneVisibility, 0.0, 0.0\)/);
  const prepare = main(graph, 'prepare');
  assert.match(prepare, /solarVisibility = 1\.0/);
  assert.match(prepare, /if \(!\(hit.t < 0.0\)\)/);
  assert.doesNotMatch(prepare, /getPrimarySkyColor|DirectCompactPixel\(/);
  assert.match(prepare, /if \(hit.isRing > 0.5\) \{ color = hit.color; \}/);
});

test('cloud banks keep same stride/schedule with no-op new entries and original sky/cloud policy', () => {
  const original = input({ cloudTransport: true }), graph = extend(original, ray, { cloudTransport: true });
  assert.equal(graph.manifest.bytesPerPixel, 128);
  assert.deepEqual(Object.keys(graph.files), Array.from(STAGES, s => s.file));
  for (const phase of ['sky-setup', 'sky-samples', 'sky-compose']) {
    assert.doesNotMatch(main(graph, phase), /directStageRecords\[|getPrimarySkyColor|intersectGravityBody/);
  }
  assert.match(main(graph, 'prepare'), /if \(hit.t < 0.0\) \{ color = getPrimarySkyColor\(rd\); \}/);
  assert.match(main(graph, 'prepare'), /\.color = color;\n  directStageRecords\[recordIndex\]\.solarVisibility = 1.0/);
  assert.equal(fn(graph.files['direct-prepare.wgsl'], 'getSkyColorInternal'), fn(original.files['direct-prepare.wgsl'], 'getSkyColorInternal'));
  assert.match(fn(graph.files['direct-prepare.wgsl'], 'getSkyColorInternal'), /integrateClouds\(rd, -1.0\)/);
});

test('record-zero metadata reproduces canonical per-view math before miss classification', () => {
  const graph = extend(input(), ray), setup = main(graph, 'sky-setup');
  const canonical = fn(ray.createRaySkyWGSL(), 'getSkyColorInternal');
  const calculation = canonical.slice(canonical.indexOf('  let atmosphereThicknessForGlow ='),
    canonical.indexOf('  let sunViewLuma ='));
  assert.ok(setup.includes(calculation));
  assert.equal((setup.match(/skyVisibility =/g) || []).length, 1);
  assert.equal((setup.match(/skySolarTransmittance =/g) || []).length, 1);
  assert.ok(setup.indexOf('arrayLength(&directStageRecords)') < setup.indexOf('skyVisibility ='));
  for (const phase of ['sky-samples', 'prepare', 'lighting', 'solar-visibility', 'solar-lighting', 'compose']) {
    assert.doesNotMatch(main(graph, phase), /skyVisibility|skySolarTransmittance/);
  }
  const factory = ray.createRaySkyWGSL;
  try {
    ray.createRaySkyWGSL = () => factory().replace('betaM * 0.35', 'betaM * 0.25');
    const changed = extend(input(), ray);
    assert.match(main(changed, 'sky-setup'), /betaM \* 0.25/);
    assert.doesNotMatch(fn(changed.files['direct-sky-compose.wgsl'], 'directSkyWavefrontColor'), /betaM \* 0.25/);
    for (const marker of ['  let atmosphereThicknessForGlow =', '  var sunViewTransmittance = vec3f(1.0);', '  let sunViewLuma =']) {
      ray.createRaySkyWGSL = () => factory().replace(marker, marker + marker);
      assert.throws(() => extend(input(), ray), /policy changed/);
    }
  } finally { ray.createRaySkyWGSL = factory; }
});

test('canonical optical/sample/alpha math mutations propagate and new sources resolve after pruning', () => {
  const factory = ray.createRayAtmosphereWGSL;
  try {
    ray.createRayAtmosphereWGSL = () => factory().replace('1.0e-12', '2.0e-12')
      .replace('0.299, 0.587, 0.114', '0.298, 0.588, 0.114').replace('rayLen / 4.0', 'rayLen / 5.0');
    const graph = extend(input(), ray);
    assert.match(fn(graph.files['direct-sky-compose.wgsl'], 'atmosphereSampleOptics'), /2.0e-12/);
    assert.match(fn(graph.files['direct-sky-compose.wgsl'], 'directSkyWavefrontIntegral'), /0.298, 0.588, 0.114/);
    assert.match(fn(graph.files['direct-sky-samples.wgsl'], 'opticalDepthToSun'), /rayLen \/ 5.0/);
  } finally { ray.createRayAtmosphereWGSL = factory; }
  for (const cloudTransport of [false, true]) {
    for (const [name, source] of Object.entries(extend(input({ cloudTransport }), ray, { cloudTransport }).files)) {
      const selected = window.EngineWgslModuleSelector.selectStageModuleSource(source, 'directMain');
      assert.match(selected, /fn directMain\(/, name);
      if (!cloudTransport && name === 'direct-sky-compose.wgsl') {
        assert.doesNotMatch(selected, /fn opticalDepthToSun|fn intersectGravityBody\(/);
      }
    }
  }
});
