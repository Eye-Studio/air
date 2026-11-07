import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildReliefRadialDomainStage } from '../tools/relief-radial-domain-stage.mjs';
import { buildReliefCoreRectangleStage } from '../tools/relief-core-rectangle-stage.mjs';
import { createReliefInlineDomainWGSL as create } from '../tools/relief-inline-domain.mjs';

const loaded = await loadRayTransport('specular'), selector = loaded.window.EngineWgslModuleSelector;
function fixture() {
  const pointFrame = new Float32Array(32); pointFrame[3] = 6371000; pointFrame[7] = pointFrame[11] = 513;
  pointFrame[15] = 32; pointFrame[18] = 200000; pointFrame[19] = -200000;
  return { pointFrame, grid: { width: 32, height: 16, stride: 8, coordinate: { x: [33, 479], y: [33, 479] } }, selector };
}
const fn = (code, name) => selector.functionRange(code, name).text;
const names = code => [...selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
const externalize = text => text.replace(/\bqaWorldFrame\.words\[(\d+)u?\]/g, (_, n) => `qaInlineFrameWord(${n}u)`)
  .replaceAll('qaRadialFrame.cameraHeight', 'vec4f(uCamPos(),uCameraHeight())')
  .replaceAll('qaRadialFrame.bodyRadius', 'vec4f(uBodyCenter(),uGravityBodyRadius())');

test('inline ABI has two callable entries and only readonly group3 binding6', () => {
  const output = create(fixture()), code = selector.maskStageComments(output.code);
  assert.doesNotMatch(code, /@compute|@builtin|var<uniform>|\b(?:qaWorldInputs|qaWorldOutputs|qaWorldFrame|qaRadialFrame|qaRectWorlds|qaRectOutputs|gid)\b/);
  assert.deepEqual([...code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)].map(m => [+m[1], +m[2]]), [[3, 6]]);
  assert.ok(code.includes('fn qaInlineWorldDomain(sample: QaWorldInput) -> QaWorldOutput'));
  assert.ok(code.includes('fn qaInlineSourceRectangle(query: QaRectWorld) -> QaRectOutput'));
  assert.deepEqual(output.manifest.cellsLayout, { binding: 6, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } });
});

test('all non-entry functions retain exact factory bodies except explicit runtime frame accesses', () => {
  const input = fixture(), world = buildReliefRadialDomainStage(input.pointFrame), rectangle = buildReliefCoreRectangleStage(input.grid);
  const output = create(input);
  for (const stage of [world, rectangle]) for (const name of names(stage.code)) if (name !== stage.entryPoint) {
    assert.equal(fn(output.code, name), externalize(fn(stage.code, name)), name);
  }
  assert.equal(fn(output.code, 'qaInlineFrameWord'), `fn qaInlineFrameWord(index: u32) -> vec4f {
  return globalReliefPointVector(u32(globalRelief[15]) + 4u + index * 4u);
}`);
  const declared = new Set(names(output.code));
  assert.equal(declared.size, names(world.code).length + names(rectangle.code).length + 1);
  for (const source of [fn(output.code, 'qaInlineWorldDomain'), fn(output.code, 'qaInlineSourceRectangle')]) {
    const calls = [...source.matchAll(/\b(qa\w+)\s*\(/g)].map(m => m[1]);
    for (const name of calls) assert.ok(declared.has(name), name);
  }
});

test('entries reverse exactly after removing parameter/resource adapters and result returns', () => {
  const input = fixture(), output = create(input);
  const originalWorld = fn(buildReliefRadialDomainStage(input.pointFrame).code, 'qaReliefWorldDomainMain');
  let world = fn(output.code, 'qaInlineWorldDomain');
  assert.doesNotMatch(world, /\breturn\s*;/);
  assert.ok(world.includes('if (qaDValid) { qaInlineWorldResult.radial=vec4f(radial,1.0,0.0); }'));
  assert.ok(world.includes('qaDValid=true;\n  let q='));
  world = world.replace('  return qaInlineWorldResult;\n}', '}').replaceAll('return qaInlineWorldResult;', 'return;')
    .replace('fn qaInlineWorldDomain(sample: QaWorldInput) -> QaWorldOutput {',
      'fn qaReliefWorldDomainMain(@builtin(global_invocation_id) gid: vec3u) {\n  let id=gid.x; if (id>=min(arrayLength(&qaWorldInputs),arrayLength(&qaWorldOutputs))) { return; }')
    .replace('var qaInlineWorldResult=', 'qaWorldOutputs[id]=').replaceAll('qaInlineWorldResult', 'qaWorldOutputs[id]')
    .replace('qaDValid=true;', 'qaDValid=true; let sample=qaWorldInputs[id];');
  assert.equal(world, externalize(originalWorld));
  const originalRect = fn(buildReliefCoreRectangleStage(input.grid).code, 'qaReliefCoreRectangleMain');
  let rect = fn(output.code, 'qaInlineSourceRectangle');
  assert.doesNotMatch(rect, /\breturn\s*;/);
  rect = rect.replace('  return qaInlineRectResult;\n}', '}').replaceAll('return qaInlineRectResult;', 'return;')
    .replace('fn qaInlineSourceRectangle(query: QaRectWorld) -> QaRectOutput {',
      'fn qaReliefCoreRectangleMain(@builtin(global_invocation_id) gid: vec3u) {\n  let id = gid.x;\n  if (id >= min(arrayLength(&qaRectWorlds), arrayLength(&qaRectOutputs))) { return; }')
    .replace('var qaInlineRectResult =', 'qaRectOutputs[id] =').replaceAll('qaInlineRectResult', 'qaRectOutputs[id]')
    .replace('  if (arrayLength(&qaRectCells)', '  let query = qaRectWorlds[id];\n  if (arrayLength(&qaRectCells)');
  // Restore the canonical query load placement after the cell-extent guard.
  rect = rect.replace('  let query = qaRectWorlds[id];\n', '').replace('  if (arrayLength(&qaRectCells) != 512u) { return; }',
    '  if (arrayLength(&qaRectCells) != 512u) { return; }\n  let query = qaRectWorlds[id];');
  assert.equal(rect, originalRect);
});

test('shape-only code ignores frame values and source root domain without mutating factories', () => {
  const input = fixture(), before = [...input.pointFrame], world = buildReliefRadialDomainStage(input.pointFrame), rect = buildReliefCoreRectangleStage(input.grid);
  const first = create(input), other = fixture(); other.pointFrame[0] = 123; other.pointFrame[16] = 64;
  other.pointFrame[3] = 7000000; other.grid.coordinate = { x: [-100, 100], y: [0, 256] };
  assert.equal(first.code, create(other).code);
  assert.deepEqual([...input.pointFrame], before);
  assert.deepEqual(buildReliefRadialDomainStage(input.pointFrame), world);
  assert.deepEqual(buildReliefCoreRectangleStage(input.grid), rect);
  first.manifest.pointFrame[3] = 0; assert.equal(input.pointFrame[3], 6371000);
  assert.equal(first.manifest.broadGuardIncluded, false);
  for (const [key, value] of Object.entries(first.manifest)) if (key === 'canRejectRay' || /Certificate$|Accepted$/.test(key)) assert.equal(value, false);
});

test('malformed inputs and selector/range drift fail closed', () => {
  assert.throws(() => create());
  for (const edit of [x => { x.selector = {}; }, x => { x.pointFrame = Array(32); }, x => { x.grid.width = 3; },
    x => { x.selector = { ...selector, maskStageComments: code => selector.maskStageComments(code).slice(1) }; }]) {
    const input = fixture(); edit(input); assert.throws(() => create(input));
  }
  for (const change of [r => ({ ...r, start: r.start + 1 }), r => ({ ...r, end: r.end + 1 }), r => ({ ...r, text: r.text + ' ' })]) {
    const input = fixture(); input.selector = { ...selector, functionRange(code, name) { return change(selector.functionRange(code, name)); } };
    assert.throws(() => create(input), /range drift/);
  }
});
