import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../shaders/compute/liquid-contact-impulse.wgsl', import.meta.url),
  'utf8',
).replaceAll('\r\n', '\n');

const ENTRIES = [
  'reduceContactPartials',
  'sumContactImpulse',
  'publishContactImpulse',
];

function fnBody(name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const next = source.indexOf('\nfn ', start + 1);
  return next < 0 ? source.slice(start) : source.slice(start, next);
}

test('contact impulse source exposes exact three entries and binding ABI', () => {
  for (const name of ENTRIES) {
    assert.match(source, new RegExp(`fn ${name}\\(`));
    assert.equal(source.split(`fn ${name}(`).length - 1, 1);
  }
  assert.equal([...source.matchAll(/@compute/g)].length, 3);
  assert.match(source, /@workgroup_size\(64\)/);
  for (let b = 0; b <= 5; b++) {
    assert.equal(source.split(`@group(0) @binding(${b})`).length - 1, 1);
  }
  assert.match(source, /var<uniform> lci: LiquidContactImpulseParams/);
  assert.match(source, /var<storage, read> contactRecords: array<vec4f>/);
  assert.match(source, /var<storage, read_write> contactPartials: array<vec4f>/);
  assert.match(source, /var<storage, read_write> contactWorking: array<vec4f>/);
  assert.match(source, /var<storage, read_write> contactRoot: array<atomic<u32>>/);
  assert.match(source, /var<storage, read_write> contactFeedback: array<vec4f>/);
  assert.match(source, /LCI_MAX_CAP: u32 = 8192u/);
  assert.match(source, /control: vec4u/);
});

test('reduce uses deterministic 64-lane tree, uniform group guard and zero-on-reject', () => {
  const reduce = fnBody('reduceContactPartials');
  assert.match(source, /fn lciPartialGroups\(\) -> u32 \{\s*return max\(1u, \(lci\.control\.x \+ 63u\) \/ 64u\);/s);
  assert.match(reduce, /let groups = lciPartialGroups\(\);/);
  assert.match(reduce, /if \(gid >= groups\) \{ return; \}/);
  assert.match(reduce, /for \(var stride = 32u; stride > 0u; stride \/= 2u\)/);
  assert.match(reduce, /workgroupBarrier\(\)/);
  assert.match(reduce, /lciFailRoot\(\)/);
  assert.match(reduce, /contactPartials\[base\] = vec4f\(0\.0\);/);
  assert.match(source, /rec\.w == 0\.0/);
  assert.match(reduce, /lciRecordOk\(recJ\)/);
  assert.match(reduce, /lciRecordOk\(recK\)/);
  assert.doesNotMatch(reduce, /\* dt|\/ dt|cross\(/);
  assert.doesNotMatch(reduce, /\bmass\b/);
});

test('sum sticky-fails invalid/overflow, zeros working on root failure, never clears root', () => {
  const sum = fnBody('sumContactImpulse');
  assert.match(sum, /if \(local\.x != 0u\) \{ return; \}/);
  assert.match(sum, /atomicLoad\(&contactRoot\[0\]\) != 0u/);
  assert.match(sum, /contactWorking\[0\] = vec4f\(0\.0\);/);
  assert.match(sum, /contactWorking\[1\] = vec4f\(0\.0\);/);
  assert.match(sum, /atomicOr\(&contactRoot\[0\], 1u\)|lciFailRoot\(\)/);
  assert.match(sum, /lciAdd3/);
  assert.doesNotMatch(source, /atomicStore\(&contactRoot\[0\], 0u\)/);
  assert.doesNotMatch(sum, /cross\(/);
  assert.doesNotMatch(sum, /\* dt|\/ dt/);
});

test('publish writes J/K/metadata after root check and cannot sticky-fail', () => {
  const publish = fnBody('publishContactImpulse');
  assert.match(publish, /if \(local\.x != 0u\) \{ return; \}/);
  assert.match(publish, /atomicLoad\(&contactRoot\[0\]\) == 0u/);
  assert.match(publish, /contactFeedback\[0\] = vec4f\(j, 0\.0\);/);
  assert.match(publish, /contactFeedback\[1\] = vec4f\(k, 0\.0\);/);
  assert.match(publish, /bitcast<vec4f>\(vec4u\(frameId, accepted, 1u, 0u\)\)/);
  assert.doesNotMatch(publish, /atomicOr/);
  assert.doesNotMatch(publish, /atomicStore/);
  assert.doesNotMatch(publish, /lciFailRoot/);
  assert.doesNotMatch(publish, /cross\(/);
});
