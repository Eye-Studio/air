import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { inlineSolarTerminal } from '../tools/candidates/solar-terminal-inline.mjs';

const context = { window: {} };
runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
const selector = context.window.EngineWgslModuleSelector;
const fixture = `
struct SpecularContinuationLeaf { rd: vec3f, color: vec3f, status: f32, }
struct Record { leaf: SpecularContinuationLeaf, }
@group(0) @binding(0) var<storage, read_write> specularStageRecords: array<Record>;
fn getSkyColorInternal(rd: vec3f, mode: f32) -> vec3f { return rd * mode; }
fn getSkyColor(rd: vec3f) -> vec3f { return getSkyColorInternal(rd, 0.0); }
fn unused() -> f32 { return 9.0; }
fn specularSolarLight(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {
  if (waterMode) {
    if (leaf.status < 0.0) { return getSkyColor(leaf.rd) * 2.0; }
    if (leaf.status < 1.0) { return vec3f(0.0); }
  } else {
    if (leaf.status < 2.0) { return getSkyColor(leaf.rd); }
    if (leaf.status < 3.0) { return leaf.color; }
  }
  var color = leaf.color * 3.0;
  if (waterMode) { color *= 2.0; }
  return color;
}
@compute @workgroup_size(8, 8, 1)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let recordIndex = gid.x;
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }
  let leaf = specularStageRecords[recordIndex].leaf;
  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);
}
`;
const archived = JSON.parse(readFileSync(new URL('../docs/evidence/star-hash-20261105-records.json', import.meta.url), 'utf8')).plan.skyOriginalSource;

for (const [label, source] of [['minimal', fixture], ['archived Solar', archived]]) {
  test(`${label}: exact five terminal stores, pure forwarding, unchanged retained helpers`, () => {
    const { code, proof } = inlineSolarTerminal(source);
    assert.equal(proof.returnCount, 5);
    assert.equal(proof.skyForwardCount, 2);
    assert.deepEqual(proof.namedBoundaries, ['specularMain', 'specularSolarLight', 'getSkyColor']);
    assert.deepEqual(proof.changedFunctions, ['specularMain']);
    assert.ok(proof.removedFunctions.includes('specularSolarLight'));
    assert.notEqual(proof.sourceSha256, proof.codeSha256);
    const main = selector.functionRange(code, 'specularMain').text;
    const originalMain = selector.functionRange(source, 'specularMain').text;
    const originalHelper = selector.functionRange(source, 'specularSolarLight').text;
    const expectedBody = originalHelper.slice(originalHelper.indexOf('{') + 1, -1)
      .replaceAll('getSkyColor(leaf.rd)', 'getSkyColorInternal(leaf.rd, 0.0)')
      .replace(/\breturn\b([^;{}]*);/g, (_, expression) =>
        `{ specularStageRecords[recordIndex].leaf.color =${expression}; return; }`);
    assert.equal(main, originalMain.replace(
      '  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);',
      `  {\n    let waterMode = false;${expectedBody}\n  }`,
    ));
    assert.equal((main.match(/specularStageRecords\[recordIndex\]\.leaf\.color =/g) ?? []).length, 5);
    assert.equal((main.match(/getSkyColorInternal\(leaf\.rd, 0\.0\)/g) ?? []).length, 2);
    assert.match(main, /let leaf = specularStageRecords\[recordIndex\]\.leaf;/);
    assert.match(main, /let waterMode = false;/);
    assert.equal((main.match(/if \(waterMode\)/g) ?? []).length, 2);
    assert.doesNotMatch(main, /return\s+[^;\s}]/);
    for (const match of selector.maskStageComments(code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (match[1] !== 'specularMain') {
        assert.equal(selector.functionRange(code, match[1]).text, selector.functionRange(source, match[1]).text);
      }
    }
    for (const attribute of ['group', 'binding', 'workgroup_size', 'compute']) {
      const pattern = new RegExp(`@${attribute}\\b(?:\\([^)]*\\))?`, 'g');
      assert.deepEqual(code.match(pattern), source.match(pattern));
    }
    assert.throws(() => inlineSolarTerminal(code));
  });

  const mutations = [
    ['helper signature', s => s.replace('waterMode: bool', 'waterMode: u32')],
    ['helper return count', s => s.replace('return color;', 'let retained = color;')],
    ['void helper return', s => s.replace('return color;', 'return;')],
    ['wrapper arithmetic', s => s.replace('return getSkyColorInternal(rd, 0.0);', 'return getSkyColorInternal(rd, 0.0) * 2.0;')],
    ['wrapper work', s => s.replace('return getSkyColorInternal(rd, 0.0);', 'let x = rd; return getSkyColorInternal(rd, 0.0);')],
    ['sky call argument', s => s.replace('getSkyColor(leaf.rd)', 'getSkyColor(-leaf.rd)')],
    ['call flag', s => s.replace('specularSolarLight(leaf, false)', 'specularSolarLight(leaf, true)')],
    ['call leaf', s => s.replace('specularSolarLight(leaf, false)', 'specularSolarLight(otherLeaf, false)')],
    ['extra entry work', s => s.replace('= specularSolarLight(leaf, false);', '= specularSolarLight(leaf, false);\n  let extra = 1u;')],
    ['entry missing', s => s.replace('fn specularMain(', 'fn otherMain(')],
    ['waterMode collision', s => s.replace('  let leaf =', '  let waterMode = true;\n  let leaf =')],
    ['captured recordIndex', s => s.replace('return color;', 'return color * f32(recordIndex);')],
    ['captured gid', s => s.replace('return color;', 'return color * f32(gid.x);')],
    ['internal callee entry collision', s => s.replace('  let leaf =', '  let getSkyColorInternal = 1u;\n  let leaf =')],
    ['internal callee helper collision', s => s.replace('return color;', 'let getSkyColorInternal = 1u; return color;')],
    ['leaf not a value snapshot', s => s.replace('let leaf = specularStageRecords', 'var leaf = specularStageRecords')],
    ['duplicate helper', s => s + '\n' + selector.functionRange(s, 'specularSolarLight').text],
    ['non-top-level call', s => s.replace('  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);', '  if (true) {\n  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);\n  }')],
  ];
  for (const [name, mutate] of mutations) {
    test(`${label}: fails closed for ${name}`, () => {
      const changed = mutate(source);
      assert.notEqual(changed, source, 'mutation must actually change input');
      assert.throws(() => inlineSolarTerminal(changed));
    });
  }
}

test('comments cannot provide fake helper returns or wrapper purity', () => {
  const source = fixture.replace('return color;', '// return color;\n  return;');
  assert.throws(() => inlineSolarTerminal(source));
});

test('rejects missing and non-string source', () => {
  for (const source of ['', null, undefined, 1]) assert.throws(() => inlineSolarTerminal(source));
});
