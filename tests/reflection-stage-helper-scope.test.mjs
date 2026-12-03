import test from 'node:test';
import { restoreSolarEnergyHistory } from './helpers/solar-energy-history.mjs';
import { restoreSolarZeroVisibilityHistory } from '../tools/solar-zero-visibility-fixture.mjs';
import { restoreSceneBodyQueryHistory } from './helpers/scene-body-query-history.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { restoreLeafLightingHistory } from './helpers/leaf-lighting-history.mjs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {restoreOrbitalDimensionHistory} from './helpers/orbital-dimension-history.mjs';
import {restoreOrbitalRibFilterHistory} from './helpers/orbital-rib-filter-history.mjs';
import {restoreRigidRasterHistory} from './helpers/rigid-raster-history.mjs';
import {restoreLineShadowControlHistory} from './helpers/line-shadow-control-history.mjs';
import {
  restorePlanetImageryHistory,
  undoBmngTerrainSampleArgOrder,
} from './helpers/planet-imagery-history.mjs';
import {restoreSkyBodyReuseHistory} from './helpers/sky-body-reuse-history.mjs';
import { createWaterSecondaryGeometryWGSL } from '../shaders/webgpu/water-secondary-geometry.mjs';
import { validateCharacterAnyHitTraversal } from '../tools/character-anyhit-fixture.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-glass-transport-builder.js', import.meta.url), 'utf8'), context);
const { selectStageHelperSource: select, stageHelperRanges: ranges, removeStageWrappers } = context.window.EngineGlassTransportBuilder;
const names = source => Array.from(ranges(source), r => r.name);
const originalCharacter = readFileSync(new URL('../tools/fixtures/character-bvh-original-dc33e7f.wgsl', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const characterRange = (source, name) => context.window.EngineGlassTransportBuilder.functionRange(source, name).text;
function restoreCharacterSlabHistory(source) {
  const query = characterRange(source, 'characterBvhQuery');
  const original = characterRange(originalCharacter, 'characterBvhHit');
  validateCharacterAnyHitTraversal(query, characterRange(source, 'characterBvhHit'), original);
  const begin = query.indexOf('    let lo = vec3f(characterTris[b],');
  const end = query.indexOf('    if (!overlap || near > far)', begin);
  assert.ok(begin >= 0 && end > begin, 'one exact independently tested vector slab');
  const scalar = original.slice(original.indexOf('    var near = 0.001;'), original.indexOf('    if (!overlap || near > far)'));
  return source.replace(query, query.slice(0, begin) + scalar + query.slice(end));
}

test('rigid historical projection admits only the exact independently reviewed decoder',()=>{
  const scope={window:{}};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-pro-gbuffer.js',import.meta.url),'utf8'),scope);
  const current=scope.window.EngineShaderChunks.webgpuRay.createRayProGBufferLoadWGSL();
  const restored=restoreRigidRasterHistory(current);
  assert.doesNotMatch(restored,/proRasterRigidFlag/);
  assert.match(restored,/h3\.xy,h2\.a/);
  for(const changed of [current.replace('& 64','& 32'),current.replace('clamp(-h2.a - 2.0','clamp(-h2.a - 3.0'),current+current]){
    assert.throws(()=>restoreRigidRasterHistory(changed),/exact reviewed rigid decode/);
  }
});

test('helper closure retains exact bodies, transitive calls and declaration order', () => {
  const pool = 'fn b() -> f32 { return a(); }\nfn unused() {}\nfn a() -> f32 { return 1.0; }';
  assert.equal(select(pool, 'fn entry() { let x = b(); }', 'fn entry() {}'),
    'fn b() -> f32 { return a(); }\nfn a() -> f32 { return 1.0; }');
  assert.deepEqual(names(select(pool, 'fn entry() {}', 'fn entry() {}\nfn shared() { let x = b(); }')), ['b', 'a']);
});

test('shared terrain imagery binding uses texture_2d_array layer 0 on browser and native', () => {
  const header = readFileSync(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8');
  const scene = readFileSync(new URL('../shaders/webgpu/ray-scene.js', import.meta.url), 'utf8');
  const browserPipelines = readFileSync(new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url), 'utf8');
  const nativePipelines = readFileSync(new URL('../native/src/gfx/pipelines.rs', import.meta.url), 'utf8');
  const textures = readFileSync(new URL('../rhi/webgpu-textures.js', import.meta.url), 'utf8');
  assert.match(header, /texture_2d_array<f32>/);
  assert.match(header, /TERRAIN_IMAGERY_LAYER: u32 = 0u/);
  assert.match(scene, /fn bmngPrimaryPhysicalLayer\(\) -> u32/);
  assert.match(scene, /textureSampleLevel\(terrainTexture, groundSampler, pixelUv, layer, lod\)/);
  assert.match(scene, /clamp\(round\(u\.bmngTerrainBlend\.x \/ BMNG_PRIMARY_PHYSICAL_SCALE\), 0\.0, 1\.0\)/);
  const sceneBrowser = browserPipelines.match(/function sceneBindGroupLayoutEntries[\s\S]*?^\s{2}\}/m)?.[0];
  assert.match(sceneBrowser, /binding: 5, visibility: stage, texture: \{ sampleType: 'float', viewDimension: '2d-array' \}/);
  const sceneNative = nativePipelines.match(
    /pub fn create_scene_bind_group_layout_with_relief[\s\S]*?label: Some\("ray-bind-group-layout"\)/,
  )?.[0];
  assert.match(sceneNative, /terrain_imagery_binding\(5, visibility\)/);
  const postStart = nativePipelines.indexOf('let post_bind_group_layout');
  const postEnd = nativePipelines.indexOf('let post_pipeline =', postStart);
  const postNative = nativePipelines.slice(postStart, postEnd);
  assert.match(postNative, /texture_binding\(5, wgpu::ShaderStages::COMPUTE\)/);
  assert.doesNotMatch(postNative, /terrain_imagery_binding/);
  assert.match(textures, /dimension: '2d-array'/);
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
    ['glossyStagePrepare'], ['glossyTraceSample'], ['glossyTraceSample'],
    ['glossyPackWaterLeaf', 'glossyExpandSample'],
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
function undoBmngBindingIsolationForFrozenProjection(source) {
  let s = compact(source);
  const foundation = '//Foundation:onearraylayer(index0)untilmulti-layerBMNGatlasisadmitted.';
  if (s.includes(foundation)) {
    assert.equal(s.split(foundation).length, 2, 'one foundation comment');
    s = s.split(foundation).join('');
  }
  const layerConst = 'constTERRAIN_IMAGERY_LAYER:u32=0u;';
  if (s.includes(layerConst)) {
    assert.equal(s.split(layerConst).length, 2, 'one terrain imagery layer const');
    s = s.split(layerConst).join('');
  }
  const arrayDecl = 'varterrainTexture:texture_2d_array<f32>;';
  const flatDecl = 'varterrainTexture:texture_2d<f32>;';
  const arraySample = 'clamp(tuv,vec2f(0.0),vec2f(1.0)),0u,0.0)';
  const flatSample = 'clamp(tuv,vec2f(0.0),vec2f(1.0)),0.0)';
  if (s.includes(arrayDecl)) {
    assert.equal(s.split(arrayDecl).length, 2, 'one terrain array binding');
    s = s.replace(arrayDecl, flatDecl);
    assert.equal(s.split(arraySample).length, 2, 'one array-layer relief sample');
    return s.replace(arraySample, flatSample);
  }
  assert.equal(s.split(flatDecl).length, 2, 'one historical flat terrain binding');
  assert.equal(s.split(flatSample).length, 2, 'one historical flat relief sample');
  assert.equal(s.split(arraySample).length, 1, 'relief sample must not double-revert array layer');
  return s;
}
// Intentional radiometry correction is tested independently. Preserve the old
// projection oracle for every other byte rather than repinning its hashes.
const currentLineWeight = compact(`// Projected emitter width and Lambert's 1/pi convert radiance to diffuse
  // outgoing radiance. The line approximation cannot subtend more than a hemisphere.
  let viewFactor = min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0);
  return lampCol * viewFactor * visibility;`);
const oldLineWeight = compact('return lampCol * ndotl * integral * visibility;');
const continuousLineTail = compact('// Keep the continuous tail: a pre-emission cutoff becomes a visible contour.');
const oldLineCutoff = compact('if (dot(irr, irr) < 0.000001) { continue; }');
// Independently tested physical domain correction; keep every historical hash.
const boundedHeadlampEdge = compact(`// Float32 normalization can put cosAngle above one; keep pow on its real domain.
  let edgeT = clamp((cosAngle - cosOuter) / max(1.0 - cosOuter, 1e-4), 0.0, 1.0);`);
const oldHeadlampEdge = compact('let edgeT = (cosAngle - cosOuter) / max(1.0 - cosOuter, 1e-4);');
const currentWaterKernel = compact(createWaterSecondaryGeometryWGSL());
const originalWaterKernel = compact(readFileSync(new URL('./fixtures/water-secondary-before-checked-launch.wgsl', import.meta.url), 'utf8'));
for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
  vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
}
const currentCurvatureHelper = compact(context.window.EngineGlassTransportBuilder.functionRange(
  context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL(), 'waterWaveCurvatureBound').text);
const queryBlock = context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL();
const currentSurfaceQuery = compact(queryBlock.slice(queryBlock.indexOf('// Checked root query:')).trim());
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
      const emitted = [...shader.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]).filter(n => poolNames.includes(n));
      assert.deepEqual(emitted, selected);
      assert.equal(new RegExp('\\bapply' + kind[0].toUpperCase() + kind.slice(1) + 'Reflection\\s*\\(').test(shader), false);
      assert.equal(/\bapplyProEffectsReflect\s*\(/.test(shader), false);
      for (const name of selected.filter(n => !n.endsWith('StagePrepare'))) {
        assert.equal(builder.functionRange(shader, name).text, builder.functionRange(graph.helpersWGSL, name).text);
      }
      let projected = undoBmngTerrainSampleArgOrder(shader);
      if (kind === 'glossy' && /glossy-(center|rays)\.wgsl/.test(file)) {
        // New stages have no historical entry. Their entire external query/ABI
        // prefix must equal the independently pinned expansion's prefix.
        const prefix = shader.slice(0, shader.indexOf('fn glossyTraceSample('));
        const expansion = graph.files['glossy-expand.wgsl'];
        assert.equal(compact(prefix), compact(expansion.slice(0, expansion.indexOf('fn glossyPackWaterLeaf('))));
        return;
      }
      if (file === 'glossy-expand.wgsl') {
        // Reconstruct ONLY the former orchestration for the frozen projection
        // oracle; new entries/ownership have separate numerical GPU controls.
        const legacyHelpers = graph.helpersWGSL
          .replace('baseWeight: f32, h: Hit)', 'baseWeight: f32)')
          .replace('  sample.hit = h;', '  let h = traceScene(origin, sampleDir);\n  sample.hit = h;')
          .replace(', 1.4, traceScene(base.reflOrigin, base.reflDir))', ', 1.4)')
          .replace(', w, traceScene(base.reflOrigin, sampleDir))', ', w)');
        const prefix = shader.slice(0, shader.indexOf('fn glossyPackWaterLeaf('));
        const currentMain = builder.functionRange(shader, 'glossyMain').text;
        const eligibilityEnd = currentMain.indexOf('  if (gid.z >= 6u');
        assert.ok(eligibilityEnd > 0);
        const legacyMain = currentMain.slice(0, eligibilityEnd)
          + '  let continuation = glossyStageRecords[recordIndex];\n'
          + '  glossyStageRecords[recordIndex] = glossyStageExpand(continuation);\n}';
        projected = prefix + select(legacyHelpers, legacyMain, prefix + 'fn glossyMain() {}')
          + '@compute @workgroup_size(8, 8)\n' + legacyMain;
      }
      const history = restoreCharacterSlabHistory(projected);
      const normalized = restoreSolarEnergyHistory(restoreSceneBodyQueryHistory(restoreLineShadowControlHistory(restoreSolarZeroVisibilityHistory(file === 'specular-lighting.wgsl' ? restoreLeafLightingHistory(history, 'specular') : history))));
      assert.equal(normalized.split(currentWaterKernel).length, 2, 'exactly one complete current water kernel');
      assert.equal(normalized.split(currentCurvatureHelper).length, 2, 'exactly one shared wave curvature helper');
      assert.equal(normalized.split(currentLineWeight).length,2,'one intentional line-radiometry correction');
      assert.equal(normalized.split('letenergy=emission;').length,2,'one corrected radiance multiplier');
      assert.equal(normalized.split(continuousLineTail).length,2,'one independently tested cutoff removal');
      assert.equal(normalized.split(currentSurfaceQuery).length,2,'one independently tested checked surface query');
      assert.equal(normalized.split(currentFloorScale).length,2,'one independently tested oak material scale');
      assert.equal(normalized.split(boundedHeadlampEdge).length,2,'one independently tested headlamp domain guard');
      const originalProjection = undoLabFiltering(normalized).replace(currentWaterKernel, originalWaterKernel).replace(currentCurvatureHelper, '')
        .replace(currentLineWeight,oldLineWeight).replace('letenergy=emission;','letenergy=emission*1.15;')
        .replace(continuousLineTail,oldLineCutoff).replace(currentSurfaceQuery,originalSurfaceQuery)
        .replace(currentFloorScale,compact('const LAB_FLOOR_TILE = 1.2;'))
        .replace(boundedHeadlampEdge,oldHeadlampEdge);
      const terrainArrayDecl = '@group(0)@binding(5)varterrainTexture:texture_2d_array<f32>;';
      const terrain2dDecl = '@group(0)@binding(5)varterrainTexture:texture_2d<f32>;';
      const withPlanet = restorePlanetImageryHistory(restoreOrbitalDimensionHistory(
        restoreRigidRasterHistory(restoreOrbitalRibFilterHistory(originalProjection, true)), true));
      assert.equal(withPlanet.split(terrainArrayDecl).length, 2, 'one terrain array binding for frozen projection');
      const bmngTail = compact(
        '// Native opt-in cross-level BMNG: x=weight + 10\u00d7primaryPhysical (0|1); y/z/w unused (zero); secondary layer = 1 \u2212 primaryPhysical; all-zero weight => single physical layer 0.\n'
        + 'bmngTerrainBlend: vec4f,\n'
        + '// Exact secondary window [latMax, lonMin, lonMax, latMin] when standby is GPU-ready; all-zero => no secondary sampling.\n'
        + 'bmngTerrainSecondaryBounds: vec4f,',
      );
      assert.equal(withPlanet.split(bmngTail).length, 2, 'one exact BMNG uniform tail for frozen projection');
      const frozenProjection = restoreSkyBodyReuseHistory(
        withPlanet.replace(terrainArrayDecl, terrain2dDecl).replace(bmngTail, ''));
      assert.equal(createHash('sha256').update(undoBmngBindingIsolationForFrozenProjection(frozenProjection)).digest('hex'), projectionHashes[file]);
    });
  }
}
