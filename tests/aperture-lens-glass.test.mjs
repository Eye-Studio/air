import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createLensStateGlass } from '../shaders/webgpu/aperture-lens-glass.mjs';
import {useSecondarySkyOrigins} from '../shaders/webgpu/secondary-sky-origin.mjs';
import {useSecondaryPathAtmosphere} from '../shaders/webgpu/secondary-path-atmosphere.mjs';

const h = await loadRayTransport('glass'), range = h.builder.functionRange;
const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false,
  cloudTransport: false, primarySkyDeferred: false, lineLighting: false };
const build = p => h.manifest.buildGlassTransportWGSL(h.ray, p);
for (const [label, extra] of [['Lab', {}], ['world', { worldGeometry: true }],
  ['overview', { worldGeometry: true, globalRelief: true, reliefSourceCapability: 'overview-v1' }]])
  test(`${label} Glass preserves record ABI, each optical leg and nominal precision anchors`, () => {
    const p = { ...params, ...extra }, graph = build(p), before = JSON.stringify(graph);
    const result = createLensStateGlass({ h, graph, params: p });
    assert.equal(JSON.stringify(graph), before); assert.equal(result.manifest.bytesPerPixel, 1104);
    assert.deepEqual(result.manifest.dispatchWorkgroupsZ, { prepare: 1, expand: 1, lighting: 3, solarLighting: 3, compose: 1 });
    assert.equal(result.manifest.ordinaryAccepted, false);
    for (const [i, name] of result.manifest.stages.entries()) {
      const code = result.files[name], entry = range(code, 'glassMain').text;
      const laneCount = [1, 1, 3, 3, 1][i];
      assert.ok(entry.includes(`gid.z >= ${laneCount}u`));
      const lens = entry.indexOf('apertureStateLens = opticalStoredLens;');
      assert.ok(lens > entry.indexOf('let opticalStoredLens'));
      assert.ok(lens < entry.indexOf('let recordIndex'));
      assert.match(code, /@group\(2\) @binding\(0\)/);
      assert.match(code, /@group\(3\) @binding\(0\) var<uniform>/);
      assert.doesNotMatch(code, /aperturePixelLensAt|workgroupBarrier/);
      for (const consumer of ['glassStagePrepare', 'glassTransmissionPrepare', 'glassSpecularGlint', 'composeGlassColor'])
        if (new RegExp(`\\bfn\\s+${consumer}\\s*\\(`).test(code)) {
          const body = range(code, consumer).text;
          assert.doesNotMatch(body, /uCamPos\(\)/);
          assert.equal(body.replaceAll('apertureStateCameraPos()', 'uCamPos()'), range(graph.files[name], consumer).text);
        }
      for (const anchor of ['uCamPos', 'proCameraRay', 'intersectGlobalReliefDistance', 'orbitalLocalPoint'])
        if (new RegExp(`\\bfn\\s+${anchor}\\s*\\(`).test(graph.files[name]))
          assert.equal(range(code, anchor).text, range(graph.files[name], anchor).text);
    }
    result.manifest.tileABI.fields[0] = 'changed'; assert.notEqual(graph.manifest.tileABI.fields[0], 'changed');
  });

test('unsupported Glass topology, drift and unknown cloud camera consumers reject', () => {
  const graph = build(params);
  for (const p of [undefined, { ...params, primaryWater: true }, { ...params, primarySkyDeferred: true }])
    assert.throws(() => createLensStateGlass({ h, graph, params: p }));
  for (const mutate of [g => { g.manifest.bytesPerPixel++; }, g => { g.files['glass-prepare.wgsl'] += '\n// drift'; },
    g => { g.manifest.tileABI.binding = 2; }]) {
    const bad = structuredClone(graph); mutate(bad); assert.throws(() => createLensStateGlass({ h, graph: bad, params }));
  }
  const cloudy = { ...params, cloudTransport: true };
  assert.throws(() => createLensStateGlass({ h, graph: build(cloudy), params: cloudy }), /Unaudited camera-origin/);
});

test('scoped candidate transforms run before optical camera adaptation and leave default sources intact',()=>{
  const graph=build(params),before=JSON.stringify(graph),seen=[];
  const baseline=createLensStateGlass({h,graph,params});
  const candidate=createLensStateGlass({h,graph,params,sourceTransform:(code,name)=>{
    seen.push(name);assert.doesNotMatch(code,/apertureStateCameraPos\(/);return code;
  }});
  assert.deepEqual(candidate.files,baseline.files);assert.deepEqual(seen,Array.from(graph.manifest.stages));
  assert.equal(candidate.manifest.candidateSource,true);assert.equal(baseline.manifest.candidateSource,undefined);
  assert.equal(JSON.stringify(graph),before);
  assert.throws(()=>createLensStateGlass({h,graph,params,sourceTransform:42}));
  assert.throws(()=>createLensStateGlass({h,graph,params,sourceTransform:()=>null}));
});

test('secondary corrections reject the wrong post-optical application order',()=>{
  const runtime={...h,ray:h.manifest.createRuntimeRaySourceProvider(h.ray)};
  const graph=runtime.manifest.buildGlassTransportWGSL(runtime.ray,params);
  const optical=createLensStateGlass({h:runtime,graph,params});
  assert.throws(()=>useSecondarySkyOrigins(optical.files['glass-solar-lighting.wgsl'],range),/before optical camera adaptation/);
  assert.throws(()=>useSecondaryPathAtmosphere(optical.files['glass-compose.wgsl'],range),/before optical camera adaptation/);
});
