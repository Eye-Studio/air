import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = new URL('../shaders/webgpu/', import.meta.url);
const load = (name) => readFileSync(new URL(name, root), 'utf8');

function loadBuilders() {
  const context = vm.createContext({ window: {} });
  for (const name of [
    'wgsl-module-selector.js',
    'ray-atmosphere.js',
    'ray-atmosphere-cooperative.js',
  ]) {
    vm.runInContext(load(name), context);
  }
  return {
    ray: context.window.EngineShaderChunks.webgpuRay,
    functionRange: context.window.EngineWgslModuleSelector.functionRange,
  };
}

/** Markers are unique inside the builder's extracted function bodies. */
const markerCases = [
  ['opticalDepthToSun', '  let range = intersectGravityBodyShellRange'],
  ['integrateAtmosphereSegment', '  let atmosphereThickness ='],
  ['integrateAtmosphereSegment', '  let betaR ='],
  ['integrateAtmosphereSegment', '  let stepLen = path / 12.0;'],
  ['integrateAtmosphereSegment', `  if (traceBody) {
    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
    if (bodyHit > 0.0) {
      pathEnd = min(pathEnd, bodyHit);
    }
  }`],
  ['integrateAtmosphereSegment', '    let segmentTransmittance ='],
  ['integrateAtmosphereSegment', '      scatter = scatter +'],
  ['integrateAtmosphereSegment', '      let transSun ='],
  ['integrateAtmosphereSegment', '\n    let odSun ='],
  ['integrateAtmosphereSegment', '      let scatterCoeff = betaR * phaseR + betaM * phaseM;'],
  ['integrateAtmosphereSegment', '      let segmentScatter ='],
];

function mutateFunctionMarker(source, functionRange, name, marker, mode) {
  const range = functionRange(source, name);
  assert.equal(range.text.split(marker).length - 1, 1, `${name}: ${marker.slice(0, 40)}`);
  const replacement = mode === 'missing' ? '' : `${marker}${marker}`;
  return source.slice(0, range.start) + range.text.replace(marker, replacement) + source.slice(range.end);
}

test('old atmosphere factory stays byte-identical after cooperative builders load', () => {
  const before = vm.createContext({ window: {} });
  vm.runInContext(load('ray-atmosphere.js'), before);
  const baseline = before.window.EngineShaderChunks.webgpuRay.createRayAtmosphereWGSL();
  const { ray } = loadBuilders();
  assert.equal(ray.createRayAtmosphereWGSL(), baseline);
  assert.equal(typeof ray.createAtmosphereQuadratureWGSL, 'function');
  assert.equal(typeof ray.createAtmosphereCooperativeEntryWGSL, 'function');
});

test('quadrature lifts canonical formulas: no body hits, 4 sun samples, 12-step optics, solar units', () => {
  const { ray } = loadBuilders();
  const quadrature = ray.createAtmosphereQuadratureWGSL();
  const entry = ray.createAtmosphereCooperativeEntryWGSL();
  assert.doesNotMatch(quadrature, /intersectGravityBody\s*\(/);
  assert.match(quadrature, /intersectGravityBodyShellRange/);
  assert.match(quadrature, /\/ 4\.0/);
  assert.match(quadrature, /i < 4/);
  assert.match(quadrature, /solarIrradiance\(u\.sunDirIntensity\.w\)/);
  assert.doesNotMatch(quadrature, /sunDirIntensity\.w \* 2\.20/);
  assert.match(entry, /path\.y \/ 12\.0/);
  assert.match(entry, /for \(var i = 0u; i < 12u; i\+\+\)/);
  assert.match(entry, /local\.y \* 12u \+ /);
  assert.match(quadrature, /AtmosphereSampleOptics/);
  assert.match(quadrature, /segmentScatter/);
});

test('cooperative entry uses 16x4 workgroup, unconditional barriers, no per-frame visibility buffer', () => {
  const entry = loadBuilders().ray.createAtmosphereCooperativeEntryWGSL();
  assert.match(entry, /@compute @workgroup_size\(16, 4, 1\)/);
  assert.match(entry, /fn atmosphereCooperativeMain/);
  assert.equal((entry.match(/workgroupBarrier\(\);/g) || []).length, 2);
  assert.match(entry, /\n  workgroupBarrier\(\);\n  let path = atmospherePaths/);
  assert.match(entry, /\n  workgroupBarrier\(\);\n  if \(local\.x == 0u && inBounds\)/);
  assert.doesNotMatch(entry, /if \([^)]*\) \{\s*workgroupBarrier/);
  assert.match(entry, /var<workgroup> atmospherePaths: array<vec2f, 4>;/);
  assert.match(entry, /var<workgroup> atmosphereSamples: array<AtmosphereSampleOptics, 48>;/);
  assert.match(entry, /\(group.y \* groupsPerRow \+ group.x\) \* 4u \+ local.y/);
  assert.doesNotMatch(entry, /var<storage|var<uniform|texture_storage/);
  assert.match(entry, /No per-frame twelve-layer visibility buffer/);
});

test('missing or duplicate canonical markers fail closed through factory mutation', () => {
  const { ray, functionRange } = loadBuilders();
  const original = ray.createRayAtmosphereWGSL;
  const canonical = original();
  for (const [name, marker] of markerCases) {
    for (const mode of ['missing', 'duplicate']) {
      const mutated = mutateFunctionMarker(canonical, functionRange, name, marker, mode);
      ray.createRayAtmosphereWGSL = () => mutated;
      assert.throws(
        () => ray.createAtmosphereQuadratureWGSL(),
        /Atmosphere quadrature policy changed/,
        `${name} ${mode}: ${marker.slice(0, 40)}`,
      );
    }
  }
  ray.createRayAtmosphereWGSL = original;
});

test('coefficient and source mutations flow into new emission instead of stale duplicates', () => {
  const { ray } = loadBuilders();
  const original = ray.createRayAtmosphereWGSL;
  const canonical = original();
  const baseline = ray.createAtmosphereQuadratureWGSL();
  assert.match(baseline, /5\.802e-6/);
  assert.match(baseline, /exp\(-extinction \* density \* stepLen\)/);

  ray.createRayAtmosphereWGSL = () => canonical
    .replace('5.802e-6', '9.991e-6')
    .replace('13.558e-6', '9.992e-6')
    .replace('33.100e-6', '9.993e-6')
    .replace('vec3f(0.299, 0.587, 0.114)', 'vec3f(0.301, 0.585, 0.114)')
    .replace(
      'let segmentTransmittance = exp(-extinction * density * stepLen);',
      'let segmentTransmittance = exp(-extinction * density * stepLen * 1.125);',
    )
    .replace(
      'let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance);',
      'let segmentScatter = scatterCoeff / max(extinction, vec3f(1.0e-12)) * (vec3f(1.0) - segmentTransmittance) * 1.5;',
    );
  const emitted = ray.createAtmosphereQuadratureWGSL();
  assert.match(emitted, /9\.991e-6/);
  assert.match(emitted, /9\.992e-6/);
  assert.match(emitted, /9\.993e-6/);
  assert.doesNotMatch(emitted, /5\.802e-6|13\.558e-6|33\.100e-6/);
  assert.match(emitted, /stepLen \* 1\.125/);
  assert.match(emitted, /segmentTransmittance\) \* 1\.5;/);
  assert.notEqual(emitted, baseline);
  assert.match(ray.createAtmosphereCooperativeEntryWGSL(), /vec3f\(0.301, 0.585, 0.114\)/);
  ray.createRayAtmosphereWGSL = original;
  assert.equal(ray.createAtmosphereQuadratureWGSL(), baseline);
});

test('portable segment module owns view offsets and terrain binding without nested sky/cloud integration', async () => {
  const { ray, manifest } = await loadRayTransport('direct');
  const base = manifest.buildRayPassWGSL(ray, 'atmosphere', {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  });
  const capabilities = { worldGeometry: true, primaryWater: false };
  const source = ray.createAtmosphereCooperativeSegmentPassWGSL(base, capabilities);
  assert.match(source, /fn atmosphereCooperativeMain/);
  assert.match(source, /@workgroup_size\(16, 4, 1\)/);
  assert.match(source, /@group\(0\) @binding\(18\)/);
  assert.match(source, /return max\(1u, \(u32\(uResolution\(\).x\) \+ 3u\) \/ 4u\)/);
  assert.match(source, /return proPixelCoord\(vec3u\(index % width, index \/ width, 0u\)\)/);
  assert.match(source, /textureStore\(fxColor, atmosphereCooperativePixel\(index\), color\)/);
  assert.match(source, /select\(hit.t, -2.0, hit.isRing > 0.5\)/);
  assert.match(source, /inBounds && query.w != -2.0/);
  assert.doesNotMatch(source, /fn (?:integrateAtmosphereSegment|integrateClouds|getSkyColorInternal)\(/);
  assert.equal((source.match(/fn atmosphereDensity\(/g) || []).length, 1);
  assert.throws(() => ray.createAtmosphereCooperativeSegmentPassWGSL(null), /base module/);
  for (const invalid of [undefined, {}, { worldGeometry: false, primaryWater: false }, { worldGeometry: true, primaryWater: true }]) {
    assert.throws(() => ray.createAtmosphereCooperativeSegmentPassWGSL(base, invalid), /explicit dry-world/);
  }
  assert.throws(() => ray.createAtmosphereCooperativeSegmentPassWGSL(base.replace('fn atmosphereMain(', 'fn changedEntry('), capabilities), /one atmosphereMain/);
});

test('dispatch covers partial rows exactly once and stays within FullHD/4K device limits', () => {
  const dispatch = loadBuilders().ray.getAtmosphereCooperativeDispatch;
  for (const [width, height] of [[1, 1], [1, 19], [3, 7], [4, 5], [7, 9], [13, 7], [64, 65]]) {
    const grid = dispatch(width, height), indices = new Set();
    for (let y = 0; y < grid.groupsY; y++) for (let x = 0; x < grid.groupsX; x++) for (let lane = 0; lane < 4; lane++) {
      const index = (y * grid.groupsX + x) * 4 + lane;
      if (index >= grid.queryCount) continue;
      assert.equal(indices.has(index), false);
      indices.add(index);
    }
    assert.equal(indices.size, width * height);
  }
  for (const [width, height] of [[1920, 1080], [3840, 2160], [8192, 8192]]) {
    const grid = dispatch(width, height);
    assert.ok(grid.groupsX <= 65535 && grid.groupsY <= 65535);
    assert.equal(grid.queryCount, width * height);
    assert.ok(grid.groupsX * grid.groupsY * 4 >= grid.queryCount);
  }
  for (const values of [[0, 1], [1, -1], [1.5, 2], [Infinity, 2], [65536, 65536], [8, 2, 1]]) {
    assert.throws(() => dispatch(...values), /dimensions|overflow|group limit/);
  }
});

test('clear-air compositor retains final sky/glow and half rounding without nested air/cloud functions', async () => {
  const { ray, manifest } = await loadRayTransport('direct');
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, primarySkyDeferred: true };
  const base = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
  const capabilities = { ...params, clouds: false };
  const source = ray.createAtmosphereCooperativeCompositePassWGSL(base, capabilities);
  assert.match(source, /fn atmosphereMain\(/);
  assert.match(source, /@workgroup_size\(16, 4, 1\)/);
  assert.doesNotMatch(source, /fn atmosphereLegacyMain|fn getPrimarySkyColor\(|fn integrateAtmosphereSegment|fn integrateClouds/);
  assert.match(source, /quantizeToF16\(getPrimarySkyColorResolved\(rd, atmosphereLayer, skyQueries\)\)/);
  assert.doesNotMatch(source, /fn opticalDepthToSun\(/);
  assert.match(source, /atmosphereBodyHits\[index % 4u\]/);
  assert.match(source, /if \(cameraSunTask\) \{ pos = uCamPos\(\) \+ normalize\(uCamPos\(\) - uBodyCenter\(\)\) \* SURFACE_RAY_BIAS/);
  assert.match(source, /color = color \* \(1.0 - atmosphereLayer.a\) \+ atmosphereLayer.rgb/);
  assert.match(source, /color = color \+ u.lightColor.xyz \* glow/);
  assert.match(source, /textureStore\(fxColor, pixel, vec4f\(color, 1.0\)\)/);
  for (const invalid of [{...capabilities, clouds:true},{...capabilities,primarySkyDeferred:false},{...capabilities,primaryWater:true}]) {
    assert.throws(() => ray.createAtmosphereCooperativeCompositePassWGSL(base,invalid),/clear-air|Clear-air|dry-world/);
  }
});

test('shared manifest defers direct primary sky only when the matching cooperative compositor is requested', async () => {
  const {ray,manifest}=await loadRayTransport('direct');
  const params={maxSpheres:32,worldGeometry:true,primaryWater:false,globalRelief:true,cooperativeAtmosphere:true};
  const graph=manifest.buildDirectTransportWGSL(ray,params);
  assert.equal(graph.manifest.primarySkyDeferred,true);
  assert.doesNotMatch(graph.files['direct-prepare.wgsl'],/fn getSkyColorInternal|fn integrateAtmosphere/);
  assert.match(manifest.buildRayPassWGSL(ray,'atmosphere',params),/@workgroup_size\(16, 4, 1\)/);
  assert.match(manifest.buildRayPassWGSL(ray,'atmosphere',{...params,cooperativeAtmosphere:false,primarySkyDeferred:true}),/@workgroup_size\(8, 8\)/);
  for(const invalid of [{...params,primaryWater:true},{...params,worldGeometry:false},{...params,cooperativeAtmosphere:1}])
    assert.throws(()=>manifest.buildDirectTransportWGSL(ray,invalid),/boolean|dry-world/);
});
