import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createGlassCpuCameraReference } from '../tools/helpers/glass-cpu-camera-reference.mjs';

const h = await loadRayTransport('glass'), range = h.builder.functionRange;
const base = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  primarySkyDeferred: false, cloudTransport: false, lineLighting: false };
const build = params => h.manifest.buildGlassTransportWGSL(h.ray, params);
const changed = new Set(['glassMain', 'integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
  'getSkyColorInternal', 'getPrimarySkyColorFromProMiss', 'labSurfaceDifferentials',
  'glassStagePrepare', 'glassTransmissionPrepare', 'glassSpecularGlint', 'composeGlassColor']);

for (const [label, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${label} reference initializes independent origins before all continuation accesses`, () => {
    const params = { ...base, ...extra }, graph = build(params), before = JSON.stringify(graph);
    const reference = createGlassCpuCameraReference({ h, graph, params });
    assert.equal(JSON.stringify(graph), before); assert.equal(JSON.stringify(build(params)), before);
    assert.equal(reference.manifest.bytesPerPixel, 1104); assert.equal(Object.keys(reference.files).length, 5);
    assert.deepEqual(reference.manifest.tileABI, structuredClone(graph.manifest.tileABI));
    assert.equal(reference.manifest.cpuCameraReference.rayStride, 32);
    for (const [i, [name, code]] of Object.entries(reference.files).entries()) {
      const old = graph.files[name], entry = range(code, 'glassMain').text;
      assert.match(code, /@group\(3\) @binding\(0\) var<storage, read> qaGlassRays: array<QaGlassRay>/);
      assert.ok(entry.includes(`if (gid.z >= ${[1, 1, 3, 3, 1][i]}u)`));
      assert.ok(entry.indexOf('if (u32(pixel.x) >= dims.x') < entry.indexOf('qaGlassOrigin ='));
      assert.ok(entry.indexOf('qaGlassIndex >= arrayLength(&qaGlassRays)') < entry.indexOf('qaGlassOrigin ='));
      assert.ok(entry.indexOf('qaGlassOrigin =') < entry.indexOf('let recordIndex'));
      assert.match(entry, /u32\(pixel.y\) \* dims.x \+ u32\(pixel.x\)/);
      assert.doesNotMatch(code, /apertureState|aperturePixelLensAt/);
      for (const match of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
        const fn = range(code, match[1]).text;
        if (!changed.has(match[1])) assert.equal(fn, range(old, match[1]).text, match[1]);
        else if (match[1] !== 'glassMain') {
          assert.equal(fn.replaceAll('qaGlassOrigin', 'uCamPos()'), range(old, match[1]).text, match[1]);
        }
      }
      if (entry.includes('let camPos')) assert.match(entry, /let camPos = qaGlassOrigin/);
      assert.doesNotMatch(entry, /proCameraRay\(/);
    }
    reference.manifest.tileABI.fields[0] = 'changed'; assert.equal(graph.manifest.tileABI.fields[0], 'localOriginX');
    assert.equal(reference.manifest.ordinaryAccepted, false);
  });

test('wet, sky-stage, ABI, source drift and repeated reference reject', () => {
  const params = base, graph = build(params);
  for (const p of [undefined, { ...params, primaryWater: true }, { ...params, primarySkyDeferred: true }, { ...params, glassSkyStage: true }])
    assert.throws(() => createGlassCpuCameraReference({ h, graph, params: p }));
  for (const change of [g => { g.manifest.bytesPerPixel = 3024; }, g => { g.manifest.tileABI.binding = 2; },
    g => { g.files['glass-prepare.wgsl'] += '\n// drift'; }]) {
    const bad = structuredClone(graph); change(bad);
    assert.throws(() => createGlassCpuCameraReference({ h, graph: bad, params }));
  }
  const reference = createGlassCpuCameraReference({ h, graph, params });
  assert.throws(() => createGlassCpuCameraReference({ h, graph: reference, params }));
});

test('additional camera-origin consumers cannot pass an exact canonical facade', () => {
  const params = base, graph = structuredClone(build(params));
  const name = 'glass-prepare.wgsl';
  graph.files[name] = graph.files[name].replace('let camPos = uCamPos();', 'let camPos = qaUnexpectedOrigin();');
  graph.files[name] += '\nfn qaUnexpectedOrigin() -> vec3f { return uCamPos(); }';
  const local = { ...h, manifest: { ...h.manifest, buildGlassTransportWGSL: () => graph } };
  assert.throws(() => createGlassCpuCameraReference({ h: local, graph, params }), /Unaudited camera-origin consumer: qaUnexpectedOrigin/);
});
