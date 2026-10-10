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
const currentWaterKernel = compact(createWaterSecondaryGeometryWGSL());
const originalWaterKernel = compact(readFileSync(new URL('./fixtures/water-secondary-before-checked-launch.wgsl', import.meta.url), 'utf8'));
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-intersections.js', import.meta.url), 'utf8'), context);
const currentOcclusionHelper = compact(context.window.EngineGlassTransportBuilder.functionRange(
  context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL(), 'gravityBodyOccludes').text);
const occlusionComment = compact(`// Boolean visibility need not find a nearer terrain hit once uncovered body
// already blocks the ray. Keep masked roots and strict terrain threshold exact.`);
const currentSolarGate = 'if(gravityBodyOccludes(pos+up*SURFACE_RAY_BIAS,sunDir)){';
const originalSolarGate = 'letblocked=intersectGravityBody(pos+up*SURFACE_RAY_BIAS,sunDir);if(blocked>0.0){';
const currentSkyGate = 'letbodyBlocked=gravityBodyOccludes(uCamPos()+localUp*SURFACE_RAY_BIAS,rd);letskyVisible=select(1.0,0.0,bodyBlocked);';
const originalSkyGate = 'letbodyBlockRay=intersectGravityBody(uCamPos()+localUp*SURFACE_RAY_BIAS,rd);letskyVisible=select(1.0,0.0,bodyBlockRay>0.0);';
for (const file of ['engine/water/wave-model.js', 'shaders/webgpu/ray-water.js']) {
  vm.runInNewContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context);
}
const currentCurvatureHelper = compact(context.window.EngineGlassTransportBuilder.functionRange(
  context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL(), 'waterWaveCurvatureBound').text);
// Preserve historical emitter hashes, substituting only this separately tested module.
const currentWaveModule = compact(context.window.EngineShaderChunks.webgpuRay.createRayWaterWGSL());
const originalWaveModule = compact(readFileSync(new URL('./fixtures/water-before-wave-invariants.wgsl', import.meta.url), 'utf8'));
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-character.js', import.meta.url), 'utf8'), context);
const currentCharacterModule = compact(context.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL());
const originalCharacterModule = compact(readFileSync(new URL('./fixtures/character-before-full-surface.wgsl', import.meta.url), 'utf8'));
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
      const normalized = compact(shader);
      assert.equal(normalized.split(currentWaterKernel).length, 2, 'exactly one complete current water kernel');
      assert.equal(normalized.split(currentCurvatureHelper).length, 2, 'exactly one shared wave curvature helper');
      assert.equal(normalized.split(currentOcclusionHelper).length, 2, 'exactly one boolean visibility helper');
      assert.equal(normalized.split(currentSolarGate).length, 2, 'only solar occlusion call changes');
      assert.equal(normalized.split(currentSkyGate).length, 2, 'exactly one sky visibility call changes');
      assert.equal(normalized.split(currentWaveModule).length, 2, 'exactly one complete wave module');
      assert.equal(normalized.split(currentCharacterModule).length, 2, 'exactly one separately tested character module');
      const originalProjection = normalized.replace(currentCharacterModule, originalCharacterModule)
        .replace(currentWaveModule, originalWaveModule)
        .replace(currentWaterKernel, originalWaterKernel).replace(currentCurvatureHelper, '')
        .replace(currentOcclusionHelper, '').replace(occlusionComment, '').replace(currentSolarGate, originalSolarGate)
        .replace(currentSkyGate, originalSkyGate);
      assert.equal(createHash('sha256').update(originalProjection).digest('hex'), projectionHashes[file]);
    });
  }
}
