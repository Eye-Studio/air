import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createWaterSecondaryGeometryWGSL } from '../shaders/webgpu/water-secondary-geometry.mjs';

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
    ['glossyLightLeaf'], ['glossySampleReflectionColorStored', 'glossyStageBlurColorStored', 'glossyStageMixStored'],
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
function undoShadowControls(source) {
  const gate = 'allowShadows>0.5&&u.flags0.y>=0.5';
  const current = compact(`visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
    if (visibility > 0.0) {
      visibility = visibility * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
    }
    if (visibility > 0.0) {
      visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);
    }`);
  const prior = compact(`visibility = sphereLineLightVisibilityAnalytic(pos, a, b) * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
    visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);`);
  assert.equal(source.split(gate).length, 2, 'one independently tested global shadow gate');
  assert.equal(source.split(current).length, 2, 'one exact-zero blocker admission block');
  return source.replace(gate, 'allowShadows>0.5').replace(current, prior);
}
for (const kind of ['specular', 'glossy']) {
  const { builder, result: graph } = await loadRayTransport(kind);
  const poolNames = [...graph.helpersWGSL.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]);
  poolNames.push(kind + 'StagePrepare');
  const composeNames=['glossySampleReflectionColor','glossyStageBlurColor','glossyStageMix'];
  if(kind==='glossy')poolNames.push(...composeNames.map(name=>name+'Stored'));
  const specularComposeNames=['specularStageReflectionColor','specularStageMix'];
  if(kind==='specular')poolNames.push(...specularComposeNames.map(name=>name+'Stored'));
  let index = 0;
  for (const [file, shader] of Object.entries(graph.files)) {
    const selected = expected[kind][index++];
    test(file + ' retains only reachable local bodies and pinned original projection', () => {
      const emitted = [...shader.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]).filter(n => poolNames.includes(n));
      const expectedSelected = file==='specular-compose.wgsl' ? selected.map(n=>n+'Stored') : selected;
      assert.deepEqual(emitted, expectedSelected);
      assert.equal(new RegExp('\\bapply' + kind[0].toUpperCase() + kind.slice(1) + 'Reflection\\s*\\(').test(shader), false);
      assert.equal(/\bapplyProEffectsReflect\s*\(/.test(shader), false);
      for (const name of expectedSelected.filter(n => !n.endsWith('StagePrepare')&&!n.endsWith('Stored'))) {
        assert.equal(builder.functionRange(shader, name).text, builder.functionRange(graph.helpersWGSL, name).text);
      }
      let normalized = compact(shader);
      if(file==='specular-compose.wgsl'){
        const stored=compact(specularComposeNames.map(name=>builder.functionRange(shader,name+'Stored').text).join('\n'));
        const value=compact(specularComposeNames.map(name=>builder.functionRange(graph.helpersWGSL,name).text).join('\n'));
        assert.equal(normalized.split(stored).length,2,'one complete indexed specular helper block');
        normalized=normalized.replace(stored,value)
          .replace('specularStageMixStored(recordIndex)','specularStageMix(specularStageRecords[recordIndex])');
      }
      if(file==='glossy-compose.wgsl'){
        const stored=compact(composeNames.map(name=>builder.functionRange(shader,name+'Stored').text).join('\n'));
        const value=compact(composeNames.map(name=>builder.functionRange(graph.helpersWGSL,name).text).join('\n'));
        assert.equal(normalized.split(stored).length,2,'one complete stored helper block');
        normalized=normalized.replace(stored,value)
          .replace('glossyStageMixStored(recordIndex)','glossyStageMix(glossyStageRecords[recordIndex])');
      }
      assert.equal(normalized.split(currentWaterKernel).length, 2, 'exactly one complete current water kernel');
      assert.equal(normalized.split(currentCurvatureHelper).length, 2, 'exactly one shared wave curvature helper');
      assert.equal(normalized.split(currentLineWeight).length,2,'one intentional line-radiometry correction');
      assert.equal(normalized.split('letenergy=emission;').length,2,'one corrected radiance multiplier');
      assert.equal(normalized.split(continuousLineTail).length,2,'one independently tested cutoff removal');
      assert.equal(normalized.split(currentSurfaceQuery).length,2,'one independently tested checked surface query');
      assert.equal(normalized.split(currentFloorScale).length,2,'one independently tested oak material scale');
      const originalProjection = undoShadowControls(undoLabFiltering(normalized)).replace(currentWaterKernel, originalWaterKernel).replace(currentCurvatureHelper, '')
        .replaceAll('!(u.flags1.y>0.5)||hit.roughness<0.02||hit.roughness>=0.5',
          'u.flags1.y<0.5||hit.roughness<0.02||hit.roughness>=0.5')
        .replaceAll('u.flags1.y>0.5&&hit.roughness>=0.02&&hit.roughness<0.5',
          'u.flags1.y>0.5&&hit.roughness>0.02&&hit.roughness<0.5')
        .replace(currentLineWeight,oldLineWeight).replace('letenergy=emission;','letenergy=emission*1.15;')
        .replace(continuousLineTail,oldLineCutoff).replace(currentSurfaceQuery,originalSurfaceQuery)
        .replace(currentFloorScale,compact('const LAB_FLOOR_TILE = 1.2;'));
      assert.equal(createHash('sha256').update(originalProjection).digest('hex'), projectionHashes[file]);
    });
  }
}
