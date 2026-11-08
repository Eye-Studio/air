import test from 'node:test';
import assert from 'node:assert/strict';
import { createApertureVisibilityCoverageWGSL } from '../shaders/webgpu/aperture-visibility-coverage.mjs';

const source = createApertureVisibilityCoverageWGSL();
function body(name) {
  const start = source.indexOf(`fn ${name}(`); assert.ok(start >= 0);
  const open = source.indexOf('{', start); let depth = 1, end = open + 1;
  for (; depth; end++) { if (source[end] === '{') depth++; if (source[end] === '}') depth--; }
  return source.slice(open + 1, end - 1).replace(/\b(\d+)u\b/g, '$1');
}
const vector = (...values) => values.length === 1 ? Array(4).fill(values[0]) : values;
const contribution = new Function('coverageFinite', 'u32', 'vec4f', `return (flags,depth)=>{${body('coverageContribution')}}`)(
  Number.isFinite, value => Math.trunc(value) >>> 0, vector);
const previousValid = new Function('coverageFinite', 'floor', 'f32', `return (v,expected)=>{${body('coveragePreviousValid')}}`)(
  Number.isFinite, Math.floor, Math.fround);
const fields = values => ({ x: values[0], y: values[1], z: values[2], w: values[3] });

test('standalone source has exact count-only bindings, formats and bounded sample policy', () => {
  assert.equal(createApertureVisibilityCoverageWGSL(), source);
  assert.equal([...source.matchAll(/@group\(0\) @binding\((\d)\)/g)].length, 5);
  assert.match(source, /coverageFrame:vec4u/);
  for (const name of ['Material', 'Depth', 'Previous']) assert.match(source, new RegExp(`coverage${name}:texture_2d<f32>`));
  assert.match(source, /coverageOutput:texture_storage_2d<rgba32float,write>/);
  assert.match(source, /@compute @workgroup_size\(8,8\)/);
  assert.match(source, /coverageFrame\.w<1u\|\|coverageFrame\.w>4096u/);
  assert.match(source, /coverageFrame\.z>1u/);
  assert.doesNotMatch(source, /uCam|traceScene|lens|textureSample|atomic|var<private>/);
});

test('actual generated contribution body classifies character/noncharacter/invalid and conserves counts', () => {
  for (const flags of [0, 1, 2, 3, 4, 6, 18, 64, 66, 65504]) {
    const result = contribution(flags, 3);
    assert.deepEqual(result, (Math.trunc(flags + .01) & 2) ? [1, 0, 0, 1] : [0, 1, 0, 1]);
    assert.equal(result[0] + result[1] + result[2], result[3]);
  }
  for (const [flags, depth] of [[NaN, 1], [Infinity, 1], [-1, 1], [65505, 1], [2, NaN], [2, Infinity], [2, 0], [2, -1]])
    assert.deepEqual(contribution(flags, depth), [0, 0, 1, 1]);
});

test('actual generated previous-count predicate rejects poison, fractional/negative/mismatched/saturated totals', () => {
  for (const values of [[0, 0, 0, 0], [1, 2, 3, 6], [4095, 0, 0, 4095]])
    assert.equal(previousValid(fields(values), 4096), true);
  for (const values of [[NaN, 0, 0, 0], [0, Infinity, 0, 1], [-1, 0, 0, -1],
    [.5, .5, 0, 1], [1, 1, 1, 2], [4096, 0, 0, 4096], [0, 0, 0, 4096]])
    assert.equal(previousValid(fields(values), 4096), false);
  assert.equal(previousValid(fields([1, 0, 0, 1]), 1), false);
});

test('reset never loads history; malformed history marker precedes all current sample loads', () => {
  const entry = body('apertureVisibilityCoverageMain');
  const branch = entry.indexOf('if(coverageFrame.z==0)'), historyLoad = entry.indexOf('textureLoad(coveragePrevious');
  assert.ok(branch >= 0 && historyLoad > branch);
  assert.equal([...entry.matchAll(/textureLoad\(coveragePrevious/g)].length, 1);
  assert.ok(entry.indexOf('!coveragePreviousValid') < entry.indexOf('textureLoad(coverageMaterial'));
  assert.match(entry, /var counts=vec4f\(0\.0\)/);
  assert.match(entry, /textureStore\(coverageOutput,pixel,vec4f\(-1\.0\)\);return;/);
  assert.match(entry, /counts\+coverageContribution\(flags,depth\)/);
});

test('4096 generated scalar contributions accumulate exactly including invalid classifications', () => {
  let counts = [0, 0, 0, 0];
  for (let i = 0; i < 4096; i++) {
    assert.equal(previousValid(fields(counts), 4096), true);
    const part = contribution(i % 3 === 0 ? 2 : 0, i % 3 === 2 ? -1 : 2);
    counts = counts.map((v, c) => Math.fround(v + part[c]));
    assert.equal(counts[0] + counts[1] + counts[2], counts[3]);
  }
  assert.deepEqual(counts, [1366, 1365, 1365, 4096]);
  assert.equal(previousValid(fields(counts), 4096), false);
});
