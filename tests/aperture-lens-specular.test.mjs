import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createLensStateSpecular } from '../shaders/webgpu/aperture-lens-specular.mjs';

const h = await loadRayTransport('specular');
const range = h.builder.functionRange;
const baseParams = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false,
  cloudTransport: false, lineLighting: false };
const build = params => h.manifest.buildSpecularTransportWGSL(h.ray, params);
for (const [label, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${label} compact five stages initialize stored lens before records or camera work`, () => {
    const params = { ...baseParams, ...extra }, graph = build(params), before = JSON.stringify(graph);
    const result = createLensStateSpecular({ h, graph, params });
    assert.equal(JSON.stringify(graph), before); assert.equal(JSON.stringify(build(params)), before);
    assert.equal(result.manifest.bytesPerPixel, 384); assert.equal(result.manifest.ordinaryAccepted, false);
    for (const [name, code] of Object.entries(result.files)) {
      const entry = range(code, 'specularMain').text;
      assert.match(code, /@group\(2\) @binding\(0\) var<storage,/);
      assert.match(code, /@group\(3\) @binding\(0\) var<uniform> apertureStateSequence: vec4u/);
      assert.match(code, /@group\(3\) @binding\(1\) var apertureStateDemand: texture_2d<u32>/);
      assert.match(entry, /\.r & 1u\) == 0u/);
      assert.match(entry, /glassTile.origin \+ gid.xy/);
      const assign = entry.indexOf('apertureStateLens = storedLens;');
      assert.ok(entry.indexOf('if (u32(pixel.x) >= dims.x') < entry.indexOf('let storedLens'));
      assert.ok(assign < entry.indexOf('let recordIndex'));
      if (entry.includes('let camPos')) assert.ok(assign < entry.indexOf('let camPos'));
      if (code.includes('fn uCamPos(')) assert.equal(range(code, 'uCamPos').text,
        range(h.ray.createRayHeaderWGSL(params.maxSpheres, params.worldGeometry), 'uCamPos').text);
      for (const anchor of ['intersectGravityBodyShellRange', 'heightAboveGravityBody', 'globalReliefDirection',
        'globalReliefRadialAltitude', 'intersectGlobalReliefDistance', 'proCameraRay'])
        if (new RegExp(`\\bfn\\s+${anchor}\\s*\\(`).test(code))
          assert.equal(range(code, anchor).text, range(graph.files[name], anchor).text);
      if (code.includes('fn labSurfaceDifferentials(')) assert.equal(
        range(code, 'labSurfaceDifferentials').text.replace('pos - apertureStateCameraPos()', 'pos - uCamPos()'),
        range(h.ray.createRayBoxMaterialsWGSL(), 'labSurfaceDifferentials').text);
      assert.doesNotMatch(code, /aperturePixelLensAt|workgroupBarrier/);
      const changed = new Set(['specularMain', 'labSurfaceDifferentials', 'integrateAtmosphereSegment',
        'sunVisibilityFromCamera', 'sunVisibilityFromScene', 'getSkyColorInternal', 'getPrimarySkyColorFromProMiss']);
      for (const match of h.window.EngineWgslModuleSelector.maskStageComments(graph.files[name]).matchAll(/\bfn\s+(\w+)\s*\(/g))
        if (!changed.has(match[1]) && new RegExp(`\\bfn\\s+${match[1]}\\s*\\(`).test(code))
          assert.equal(range(code, match[1]).text, range(graph.files[name], match[1]).text);
    }
  });

test('unsupported params, ABI, source drift and repeated specialization reject', () => {
  const params = baseParams, graph = build(params);
  for (const p of [undefined, { ...params, primaryWater: true }, { ...params, primarySkyDeferred: true }])
    assert.throws(() => createLensStateSpecular({ h, graph, params: p }));
  for (const mutate of [g => { g.manifest.bytesPerPixel = 1024; }, g => { g.manifest.tileABI.binding = 2; },
    g => { g.manifest.recordType = 'SpecularContinuationPixel'; }, g => { g.manifest.stages.reverse(); },
    g => { g.files['specular-prepare.wgsl'] += '\n// drift'; }]) {
    const bad = structuredClone(graph); mutate(bad);
    assert.throws(() => createLensStateSpecular({ h, graph: bad, params }));
  }
  const result = createLensStateSpecular({ h, graph, params });
  assert.throws(() => createLensStateSpecular({ h, graph: result, params }));
  result.manifest.tileABI.fields[0] = 'mutated';
  assert.equal(graph.manifest.tileABI.fields[0], 'localOriginX');
});

test('cloud camera consumers remain unsupported rather than broad-whitelisted', () => {
  const params = { ...baseParams, cloudTransport: true }, graph = build(params);
  assert.throws(() => createLensStateSpecular({ h, graph, params }), /Unaudited camera-origin consumer: integrateClouds/);
});
