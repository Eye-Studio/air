import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { narrowSpecularExpandLoads } from '../rhi/specular-expand-narrow-loads.mjs';

// Small exact entry fixture, not the captured full WGSL module.
const entry = `@compute @workgroup_size(8, 8)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let base = specularStageRecords[recordIndex].base;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
    var leaf: SpecularContinuationLeaf;
    leaf.ro = base.reflOrigin;
    leaf.rd = base.reflDir;
    leaf.hit = h2;
    leaf.useShaded = base.useShaded;
    leaf.useApprox = 0.0;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
  specularStageRecords[recordIndex].leaf = leaf;
}
`;
const aggregate = '  let base = specularStageRecords[recordIndex].base;';
const loads = '  let expandReflOrigin = specularStageRecords[recordIndex].base.reflOrigin;\n'
  + '  let expandReflDir = specularStageRecords[recordIndex].base.reflDir;\n'
  + '  let expandUseShaded = specularStageRecords[recordIndex].base.useShaded;';

function verify(source) {
  const actual = narrowSpecularExpandLoads(source);
  const start = source.indexOf('@compute');
  assert.equal(actual.slice(0, start), source.slice(0, start));
  const original = source.slice(start).split('\n');
  const changed = actual.slice(start).replace(loads, aggregate).split('\n');
  const differences = original.flatMap((line, i) => line === changed[i] ? [] : [i]);
  assert.equal(differences.length, 4); // One trace call and three leaf assignments.
  assert.equal(original.length, changed.length);
  const accesses = [['reflOrigin', 'expandReflOrigin', 2], ['reflDir', 'expandReflDir', 2],
    ['useShaded', 'expandUseShaded', 1]];
  let restored = changed.join('\n');
  for (const [field, local, count] of accesses) {
    assert.equal(restored.split(local).length - 1, count);
    restored = restored.split(local).join(`base.${field}`);
  }
  assert.equal(restored, source.slice(start));
  assert.equal(actual.split(loads).length - 1, 1);
  assert.throws(() => narrowSpecularExpandLoads(actual), /entry shape/);
}

test('only three field access kinds change; other functions remain byte-identical', () => {
  verify('fn other() { let base = foreign(); let x = base.reflOrigin; }\n' + entry);
});

for (const [name, source] of [
  ['foreign stage', '@compute @workgroup_size(8, 8)\nfn other() {}\n'],
  ['duplicate entry', entry + entry],
  ['extra base use', entry.replace('  let h2', '  let extra = base.other;\n  let h2')],
  ['extra allowed-field use', entry.replace('  let h2', '  let extra = base.reflDir;\n  let h2')],
  ['whole aggregate use', entry.replace('  let h2', '  consume(base);\n  let h2')],
  ['changed trace math', entry.replace('base.reflDir);', '-base.reflDir);')],
  ['changed load', entry.replace(aggregate, aggregate.replace('let base', 'var base'))],
  ['trailing function', entry + 'fn extra() {}\n'],
  ['additional compute', '@compute fn extra() {}\n' + entry],
  ['local collision', 'fn expandReflOrigin() {}\n' + entry],
]) test(`rejects ${name}`, () => {
  assert.throws(() => narrowSpecularExpandLoads(source), /entry shape|collision/);
});

test('rejects non-source input', () => {
  for (const source of [null, undefined, {}, 12]) {
    assert.throws(() => narrowSpecularExpandLoads(source), TypeError);
  }
});

test('actual decoded capture Expand source, with foreign captured stages rejected', {
  skip: !process.env.AIR_SPECULAR_CAPTURE_SMOKE,
}, () => {
  const capture = decodeSpecularCapture(readFileSync(process.env.AIR_SPECULAR_CAPTURE_SMOKE));
  const stages = capture.manifest.stages;
  const expand = stages.find(stage => stage.id === 'specularExpand');
  assert.ok(expand);
  assert.ok(expand.code.length > 100000);
  verify(expand.code);
  for (const stage of stages.filter(stage => stage !== expand)) {
    assert.throws(() => narrowSpecularExpandLoads(stage.code), /entry shape/);
  }
});
