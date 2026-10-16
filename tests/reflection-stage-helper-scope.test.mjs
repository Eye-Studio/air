import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createWaterSecondaryGeometryWGSL } from '../shaders/webgpu/water-secondary-geometry.mjs';
import { singleSiteGlossyCandidate } from '../tools/glossy-single-site-candidate.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-glass-transport-builder.js', import.meta.url), 'utf8'), context);
const { selectStageHelperSource: select, stageHelperRanges: ranges, removeStageWrappers } = context.window.EngineGlassTransportBuilder;
const names = source => Array.from(ranges(source), r => r.name);

test('helper closure retains exact bodies, transitive calls and declaration order', () => {
  const pool = 'fn b() -> f32 { return a(); }\nfn unused() {}\nfn a() -> f32 { return 1.0; }';
  assert.equal(select(pool, 'fn entry() { let x = b(); }', 'fn entry() {}'),
    'fn b() -> f32 { return a(); }\nfn a() -> f32 { return 1.0; }');
  assert.deepEqual(names(select(pool, 'fn entry() {}', 'fn entry() {}\nfn shared() { let x = b(); }')), ['b', 'a']);
});

test('nested block and line comments cannot add or truncate dependencies', () => {
  const pool = '/* fn phantom() { /* } */ } */\nfn kept() { /* unused() /* } */ */ }\nfn unused() {}';
  assert.deepEqual(names(select(pool, 'fn entry() { kept(); // unused()\n}', 'fn entry() {}')), ['kept']);
  assert.throws(() => select('/* unclosed', '', ''), /Unclosed.*comment/);
});

test('unknown calls, duplicate names, collisions and nonfunction pool content fail closed', () => {
  for (const entry of ['fn entry() { missing(); }', 'fn entry() {}']) {
    assert.throws(() => select('fn unused() { missing(); }', entry, 'fn entry() {}'), /Unknown.*missing/);
  }
  assert.throws(() => select('fn a() {} fn a() {}', '', ''), /Duplicate/);
  assert.throws(() => select('fn a() {}', '', 'fn a() {}'), /collision/);
  assert.throws(() => select('const x = 1; fn a() {}', '', ''), /nonfunction/);
  assert.throws(() => select('fn a() {', '', ''), /Unclosed.*helper/);
  assert.throws(() => select(null, '', ''), /source strings/);
});

test('removing wrappers rejects any live retained caller', () => {
  const source = 'fn removed() {}\nfn caller() { removed(); }';
  assert.throws(() => removeStageWrappers(source, ['removed']), /Retained stage call/);
  assert.equal(removeStageWrappers(source, ['caller', 'removed']).trim(), '');
  assert.equal(removeStageWrappers('fn removed() {} // removed()\n', ['removed']).trim(), '// removed()');
  assert.equal(removeStageWrappers('fn removed() { /* outer /* inner */ } */ }\nfn kept() {}', ['removed']).trim(), 'fn kept() {}');
});

const expected = {
  specular: [
    ['specularStagePrepare'], ['specularPackWaterLeaf', 'specularStageExpand'],
    ['specularLightLeaf'], ['specularStageReflectionColor', 'specularStageMix'],
  ],
  glossy: [
    ['glossyStagePrepare'], ['glossyPackWaterLeaf', 'glossyExpandSample', 'glossyStageExpand'],
    ['glossyLightLeaf'], ['glossySampleReflectionColor', 'glossyStageBlurColor', 'glossyStageMix'],
  ],
};
// Pinned from independent 00765492 builders, removing only unused local functions
// and its unused applyProEffectsReflect caller. Tests need no Git at runtime.
const projectionHashes = {
  'specular-prepare.wgsl': '164522ba204a20b8502768aae8e2db9571d0c7b0ddb00e733903c95277ea5d8d',
  'specular-expand.wgsl': 'afba2a58bfca75e82e5895f6dbc690dca7b89d88fbce4cc0bebb275fd75bb0bf',
  'specular-lighting.wgsl': 'b22209fca18f63728ea2b3940425c3e35d057d04b4866f7a7faf14128bc58ba6',
  'specular-compose.wgsl': 'db9e9612051368fef5287b79c37dd4566bc85f399f7106bc0a935c10cd9f69c6',
  'glossy-prepare.wgsl': '7008cfe2ae9486b6a52ab31702d351b693c44c30fa704b1e1aa4d46bff278275',
  'glossy-expand.wgsl': 'b544f11143c89a4ed609700cca8d99e776d7caf96e7f11194f697a3e30390ff4',
  'glossy-lighting.wgsl': 'cefbbe7b80fb37d6c0530eeaef840d9b171b6de95ae422ca23743b2f997097b2',
  'glossy-compose.wgsl': 'f0853d7b2478cccb6c14b29878df3e73196658fd56cf59706a9a9f36616b472d',
};
// Keep the independent original helper-emission hashes. The intentional shared
// water-kernel correction has separate launch tests and actual scene gates;
// substitute only that exact kernel when checking unrelated emitter behavior.
const compact = source => source.replace(/\s+/g, '');
// Intentional radiometry correction is tested independently. Preserve the old
// projection oracle for every other byte rather than repinning its hashes.
const currentLineWeight = compact(`// Projected emitter width and Lambert's 1/pi convert radiance to diffuse
  // outgoing radiance. The line approximation cannot subtend more than a hemisphere.
  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);
  return lampCol * viewFactor * visibility;`);
const oldLineWeight = compact('return lampCol * ndotl * integral * visibility;');
const continuousLineTail = compact('// Keep the continuous tail: a pre-emission cutoff becomes a visible contour.');
const oldLineCutoff = compact('if (dot(irr, irr) < 0.000001) { continue; }');
const currentWaterKernel = compact(createWaterSecondaryGeometryWGSL());
const originalWaterKernel = compact(readFileSync(new URL('./fixtures/water-secondary-before-checked-launch.wgsl', import.meta.url), 'utf8'));
for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
  vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
}
const currentCurvatureHelper = compact(context.window.EngineGlassTransportBuilder.functionRange(
  context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL(), 'waterWaveCurvatureBound').text);
const queryBlock = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
const currentSurfaceQuery = compact(queryBlock.slice(queryBlock.indexOf('// Checked root query:')).trim());
const nonlinearWaveSample = compact(context.window.EngineGlassTransportBuilder.functionRange(queryBlock,'waterWaveSample').text);
const linearWaveSample = compact(readFileSync(new URL('./fixtures/water-wave-linear-before-stokes.wgsl',import.meta.url),'utf8'));
const nonlinearBounds = ['waterWaveAmplitudeBound','waterWaveSlopeBound'].map(name=>
  compact(context.window.EngineGlassTransportBuilder.functionRange(queryBlock,name).text));
const originalSurfaceQuery = compact(readFileSync(new URL('./fixtures/water-surface-before-status.wgsl', import.meta.url),'utf8'));
const currentFloorScale = compact('// Eight 20cm boards per 1.6m texture tile; shared by browser and native.\nconst LAB_FLOOR_TILE = 0.625;');
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-box-materials.js', import.meta.url),'utf8'),context);
const labKernel = context.window.EngineShaderChunks.webgpuRay.createRayBoxMaterialsWGSL();
const materialDifferentials = compact(context.window.EngineGlassTransportBuilder.functionRange(labKernel,'labSurfaceDifferentials').text);
function undoLabFiltering(source) {
  assert.equal(source.split(materialDifferentials).length,2,'one independently tested material footprint helper');
  let original = source.replace(materialDifferentials,'');
  original = original.replace(',worldDx:vec3f,worldDy:vec3f,uvDx:vec2f,uvDy:vec2f','');
  for(const [texture,scale,dx,dy] of [
    ['labFloorTexture','LAB_FLOOR_TILE','worldDx.xz','worldDy.xz'],
    ['labWallTexture','LAB_WALL_TILE','uvDx','uvDy'],
    ['labCeilingTexture','LAB_CEILING_TILE','uvDx','uvDy'],
  ]) {
    const call=`textureSampleGrad(${texture},groundSampler,tuv,${dx}*${scale},${dy}*${scale})`;
    assert.equal(original.split(call).length,2);
    original=original.replace(call,`textureSampleLevel(${texture},groundSampler,tuv,0.0)`);
  }
  const setup=compact(`let differential = labSurfaceDifferentials(pos, (*hit).normal);
  let uvDx = boxSurfaceUV(pos + differential[0], c, ax, ay, az, h, (*hit).normal) - (*hit).uv;
  let uvDy = boxSurfaceUV(pos + differential[1], c, ax, ay, az, h, (*hit).normal) - (*hit).uv;`);
  assert.equal(original.split(setup).length,2);
  return original.replace(setup,'').replace(',differential[0],differential[1],uvDx,uvDy','');
}
for (const kind of ['specular', 'glossy']) {
  const { builder, result: graph } = await loadRayTransport(kind);
  const poolNames = [...graph.helpersWGSL.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]);
  poolNames.push(kind + 'StagePrepare');
  let index = 0;
  for (const [file, shader] of Object.entries(graph.files)) {
    const selected = expected[kind][index++];
    test(file + ' retains only reachable local bodies and pinned original projection', () => {
      let projection = shader;
      if (file === 'glossy-expand.wgsl') {
        const stored = builder.functionRange(shader, 'glossyStageExpandStored').text;
        const value = builder.functionRange(graph.helpersWGSL, 'glossyStageExpand').text;
        const header = 'fn glossyStageExpand(input: GlossyContinuationPixel) -> GlossyContinuationPixel {\n  var pixel = input;';
        const tail = '  return pixel;\n}';
        assert.ok(value.startsWith(header) && value.endsWith(tail));
        const indexed = 'fn glossyStageExpandStored(recordIndex: u32) {'
          + value.slice(header.length, -tail.length).replace(/\bpixel\b/g, 'glossyStageRecords[recordIndex]') + '}';
        assert.equal(stored, singleSiteGlossyCandidate(indexed).unified, 'production matches isolated ordered single-site transform');
        assert.doesNotMatch(shader, /fn glossyStageExpand\(/);
        projection = shader.replace(stored, value).replace('  glossyStageExpandStored(recordIndex);',
          '  let continuation = glossyStageRecords[recordIndex];\n  glossyStageRecords[recordIndex] = glossyStageExpand(continuation);');
      }
      const emitted = [...projection.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]).filter(n => poolNames.includes(n));
      assert.deepEqual(emitted, selected);
      assert.equal(new RegExp('\\bapply' + kind[0].toUpperCase() + kind.slice(1) + 'Reflection\\s*\\(').test(shader), false);
      assert.equal(/\bapplyProEffectsReflect\s*\(/.test(shader), false);
      for (const name of selected.filter(n => !n.endsWith('StagePrepare'))) {
        assert.equal(builder.functionRange(projection, name).text, builder.functionRange(graph.helpersWGSL, name).text);
      }
      const normalized = compact(projection);
      const currentTubeRadius = compact('fn orbitalRingTubeRadius() -> f32 { return 125.00000000; }');
      assert.equal(normalized.split(currentTubeRadius).length, 2, 'one shared authored tube radius');
      assert.equal(normalized.split(currentWaterKernel).length, 2, 'exactly one complete current water kernel');
      assert.equal(normalized.split(currentCurvatureHelper).length, 2, 'exactly one shared wave curvature helper');
      assert.equal(normalized.split(currentLineWeight).length,2,'one intentional line-radiometry correction');
      assert.equal(normalized.split('letenergy=emission;').length,2,'one corrected radiance multiplier');
      assert.equal(normalized.split(continuousLineTail).length,2,'one independently tested cutoff removal');
      assert.equal(normalized.split(currentSurfaceQuery).length,2,'one independently tested checked surface query');
      assert.equal(normalized.split(currentFloorScale).length,2,'one independently tested oak material scale');
      let withoutNonlinear = normalized.replace(nonlinearWaveSample,linearWaveSample);
      for (const helper of nonlinearBounds) {
        assert.equal(withoutNonlinear.split(helper).length,2,'one independent nonlinear bound helper');
        withoutNonlinear = withoutNonlinear.replace(helper,'');
      }
      const stableSin = compact(builder.functionRange(shader, 'orbitalLocalSin').text);
      assert.equal(withoutNonlinear.split(stableSin).length, 2);
      let withoutOrbitalFilter = withoutNonlinear;
      for (const name of ['orbitalLocalArc', 'orbitalRibCoverage', 'orbitalRibArcFootprint']) {
        const helper = compact(builder.functionRange(shader, name).text);
        assert.equal(withoutOrbitalFilter.split(helper).length, 2);
        withoutOrbitalFilter = withoutOrbitalFilter.replace(helper, '');
      }
      withoutOrbitalFilter = withoutOrbitalFilter.replace(
        compact(builder.functionRange(shader, 'orbitalTubeHoopGlow').text),
        compact(readFileSync(new URL('./fixtures/orbital-hoop-glow-before-filter.wgsl', import.meta.url), 'utf8')));
      withoutOrbitalFilter = withoutOrbitalFilter.replace(
        compact(builder.functionRange(shader, 'cameraInsideOrbitalTube').text),
        compact('fn insideOrbitalTube(rel: vec3f) -> bool { return distToOrbitalCenterline(rel) < orbitalRingTubeRadius() * 0.92; }'))
        .replaceAll('cameraInsideOrbitalTube()', 'insideOrbitalTube(uCamPos()-uBodyCenter())');
      const withoutStableSin = withoutOrbitalFilter.replace(stableSin, '').replaceAll('orbitalLocalSin(', 'sin(');
      const residual = compact(builder.functionRange(shader, 'orbitalSurfaceResidual').text);
      const interval = compact(builder.functionRange(shader, 'orbitalIntervalHit').text);
      assert.equal(withoutStableSin.split(residual).length, 2, 'one independently GPU-tested wall sign helper');
      assert.equal(withoutStableSin.split(interval).length, 2, 'one corrected wall interval solver');
      const historicalWall = withoutStableSin.replace(residual, '').replace(interval,
        compact(readFileSync(new URL('./fixtures/orbital-interval-before-ray-residual.wgsl', import.meta.url), 'utf8')));
      const torus = compact(builder.functionRange(shader, 'intersectOrbitalTorus').text);
      assert.equal(historicalWall.split(torus).length, 2, 'one corrected planar torus query');
      const historicalTorus = historicalWall.replace(torus,
        compact(readFileSync(new URL('./fixtures/orbital-torus-before-planar-query.wgsl', import.meta.url), 'utf8')));
      const originalProjection = undoLabFiltering(historicalTorus).replace(currentWaterKernel, originalWaterKernel).replace(currentCurvatureHelper, '')
        .replace(currentLineWeight,oldLineWeight).replace('letenergy=emission;','letenergy=emission*1.15;')
        .replace(continuousLineTail,oldLineCutoff).replace(currentSurfaceQuery,originalSurfaceQuery)
        .replace(currentFloorScale,compact('const LAB_FLOOR_TILE = 1.2;'))
        .replace(currentTubeRadius,compact('fn orbitalRingTubeRadius() -> f32 { return 25.0; }'));
      assert.equal(createHash('sha256').update(originalProjection).digest('hex'), projectionHashes[file]);
    });
  }
}
