import test from 'node:test';
import assert from 'node:assert/strict';
import { createOpticalTemporalResolveWGSL, createOpticalTemporalDisplayWGSL } from '../shaders/webgpu/optical-temporal-resolve.mjs';
import { createOpticalTemporalBorrowedGuidesWGSL } from '../shaders/webgpu/optical-temporal-borrowed-guides.mjs';
import { createOpticalTemporalSparseResolveWGSL as resolve, createOpticalTemporalSparseDisplayWGSL as display } from '../shaders/webgpu/optical-temporal-sparse.mjs';

const ordinary = createOpticalTemporalResolveWGSL(), borrowedOriginal = createOpticalTemporalBorrowedGuidesWGSL();
function resultBlock(source) { return source.slice(source.indexOf('  var result=vec4f(0.0);'), source.indexOf('  textureStore(nextMean,p,result);')); }
function scalarResult(source, values) {
  const body = resultBlock(source).replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let').replace(/(\d+)u\b/g, '$1')
    .replace('vec4f((sum/count*history+sample.rgb)/(history+1.0),history+1.0)',
      'vec4f(sum.map((v,i)=>(v/count*history+sample.rgb[i])/(history+1.0)),history+1.0)')
    .replace('vec4f(sum/count,min(count/weight,f32(settings.maxHistory)))',
      'vec4f(sum.map(v=>v/count),min(count/weight,f32(settings.maxHistory)))');
  const run = new Function('good', 'present', 'sample', 'weight', 'count', 'sum', 'settings', 'vec4f', 'min', 'f32', `${body}\nreturn result;`);
  return run(values.good ?? true, values.present ?? true, { rgb: values.sample ?? [2, 4, 6] },
    values.weight ?? 1, values.count ?? 3, values.sum ?? [3, 6, 9], { maxHistory: values.cap ?? 64 },
    (...v) => v.length === 1 ? Array(4).fill(v[0]) : v.flat(), Math.min, x => x);
}
function functionBody(source, name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start); let depth = 1, end = open + 1;
  while (depth && end < source.length) { if (source[end] === '{') depth++; if (source[end] === '}') depth--; end++; }
  assert.ok(start >= 0 && depth === 0); return source.slice(start, end);
}

test('strict opt-in modes preserve owned/borrowed canonical functions, output layouts and present arithmetic', () => {
  for (const borrowed of [false, true]) {
    const source = resolve({ borrowed }), base = borrowed ? borrowedOriginal : ordinary;
    assert.match(source, /@binding\(14\) var physicalDemand:texture_2d<u32>/);
    for (const name of ['finite4', 'validGuide', 'compatible']) assert.equal(functionBody(source, name), functionBody(base, name));
    for (const declaration of base.matchAll(/@group\(0\) @binding\(\d+\)[^;]+;/g)) assert.ok(source.includes(declaration[0]));
    assert.equal(source.includes('var nextGuide:'), !borrowed); assert.equal(source.includes('var nextNormal:'), !borrowed);
    assert.match(source, /let history=min\(count\/weight,f32\(settings.maxHistory-1u\)\)/);
    assert.match(source, /result=vec4f\(\(sum\/count\*history\+sample.rgb\)\/\(history\+1.0\),history\+1.0\)/);
    const historyStart = '  if(!rejected&&settings.historyValid==1u';
    assert.equal(source.slice(source.indexOf(historyStart), source.indexOf('  var result=')),
      base.slice(base.indexOf(historyStart), base.indexOf('  var result=')));
    assert.doesNotMatch(source, /fallback/);
  }
  assert.equal(createOpticalTemporalResolveWGSL(), ordinary);
  assert.equal(createOpticalTemporalBorrowedGuidesWGSL(), borrowedOriginal);
  for (const borrowed of [null, 1, 'true', [], {}]) assert.throws(() => resolve({ borrowed }), /boolean/);
  for (const options of [null, [], false, { extra: false }]) assert.throws(() => resolve(options));
});

test('absent samples are never fetched; guide validity and reactive rejection do not depend on absence alone', () => {
  const source = resolve();
  assert.equal((source.match(/textureLoad\(currentSample/g) ?? []).length, 1);
  assert.match(source, /var sample=vec4f\(0\.0\);\n  if\(present\)\{sample=textureLoad\(currentSample,p,0\);\}/);
  assert.match(source, /let present=\(textureLoad\(physicalDemand,vec2i\(id.xy\/8u\),0\).r&1u\)!=0u/);
  assert.ok(source.indexOf('textureDimensions(physicalDemand)') < source.indexOf('textureLoad(physicalDemand'));
  assert.match(source, /let guideValid=validGuide\(g,n\)/);
  assert.match(source, /let good=guideValid&&\(!present\|\|finite4\(sample\)\)/);
  assert.match(source, /let rejected=!good\|\|!\(reactive<=0\.0\)\|\|!finite4\(m\)\|\|m.z<0.5\|\|m.w>0.5/);
  assert.match(source, /textureStore\(nextReactive,p,vec4f\(select\(0.0,1.0,rejected\)/);
  assert.match(source, /mean.w<1.0\|\|mean.w>f32\(settings.maxHistory\)/);
  assert.match(source, /textureStore\(nextGuide,p,select\(vec4f\(0.0\),g,good\)\)/);
});

test('actual generated present branch is canonical for first, fractional, capped and invalid physical samples', () => {
  for (const input of [{ count: 0, weight: 0 }, {}, { count: 32, weight: .5, sum: [32, 64, 96] },
    { cap: 2, count: 2 }, { count: 64, sum: [64, 128, 192] }, { count: .4, weight: .4 }, { good: false, sample: [NaN, 0, 0] }])
    assert.deepEqual(scalarResult(resolve(), input), scalarResult(ordinary, input));
});

test('absent result carries only accepted physical history without increment; empty/rejected/low coverage stays zero', () => {
  assert.deepEqual(scalarResult(resolve(), { present: false, sample: [NaN, NaN, NaN] }), [1, 2, 3, 3]);
  assert.deepEqual(scalarResult(resolve(), { present: false, weight: .5, count: 32, sum: [64, 32, 16] }), [2, 1, .5, 64]);
  for (const input of [{ weight: 0, count: 0 }, { weight: .49 }, { count: 0 }, { good: false }])
    assert.deepEqual(scalarResult(resolve(), { ...input, present: false }), [0, 0, 0, 0]);
  const source = resolve(); const absent = resultBlock(source).split('} else if')[1];
  assert.doesNotMatch(absent, /sample|history\+1|count\+1/);
});

function displayPixel(demand, estimate, base, current) {
  const source = display();
  let body = source.slice(source.indexOf('  let p=vec2i(id.xy);'), source.lastIndexOf('}'))
    .replace(/\blet\b/g, 'const').replace(/\bvar\b/g, 'let').replace(/(\d+)u\b/g, '$1')
    .replace('vec2i(id.xy)', '0').replace('vec2i(id.xy/8)', '0')
    .replace('all(abs(base)<=vec4f(65504.0))', 'finite(base.values)')
    .replace('all(abs(estimate.rgb)<=vec3f(65504.0))', 'finite(estimate.rgb)')
    .replace('all(abs(current)<=vec4f(65504.0))', 'finite(current.values)');
  const reads = [], object = v => ({ rgb: v.slice(0, 3), a: v[3], w: v[3], values: v }); let output;
  const run = new Function('mean', 'fallback', 'sample', 'physicalDemand', 'display', 'textureLoad', 'textureStore', 'vec3f', 'vec4f', 'finite', body);
  run('mean', 'fallback', 'sample', 'demand', 'output', name => {
    reads.push(name); if (name === 'sample') { if (!current) throw Error('Absent poison sample was loaded'); return object(current); }
    return name === 'demand' ? { r: demand } : object(name === 'mean' ? estimate : base);
  }, (_, __, value) => { output = value; }, n => [n, n, n], (...v) => v.flat(), v => v.every(x => Number.isFinite(x) && Math.abs(x) <= 65504));
  return { output, reads };
}

test('display uses physical mean or fallback RGB; absent/invalid sample alpha never replaces fallback alpha', () => {
  const fallback = [9, 8, 7, .375], physical = [1, 2, 3, 5];
  assert.deepEqual(displayPixel(0, physical, fallback).output, [1, 2, 3, .375]);
  assert.deepEqual(displayPixel(2, [0, 0, 0, 0], fallback).output, fallback, 'Only demand bit zero selects');
  assert.deepEqual(displayPixel(1, physical, fallback, [12, 13, 14, .625]).output, [1, 2, 3, .625]);
  assert.deepEqual(displayPixel(1, [0, 0, 0, 0], fallback, [NaN, 0, 0, .625]).output, fallback);
  assert.deepEqual(displayPixel(0, [NaN, 2, 3, 5], fallback).output, fallback);
  assert.deepEqual(displayPixel(0, physical, [NaN, 0, 0, NaN]).output, [1, 2, 3, 0]);
  assert.deepEqual(displayPixel(0, [0, 0, 0, 0], [NaN, NaN, NaN, NaN]).output, [0, 0, 0, 0]);
  assert.deepEqual(displayPixel(0, [70000, 0, 0, 1], fallback).output, fallback, 'No overflowing half-float output or HDR clamp');
  assert.deepEqual(displayPixel(1, [65504, -65504, 2 ** -12, 64], fallback, [65504, -65504, 2 ** -12, -.5]).output,
    [65504, -65504, 2 ** -12, -.5]);
  const source = display();
  assert.match(source, /@binding\(3\) var fallback:texture_2d<f32>/); assert.match(source, /@binding\(4\) var physicalDemand:texture_2d<u32>/);
  assert.equal((source.match(/textureLoad\(sample/g) ?? []).length, 1);
  assert.match(source, /if\(present\) \{\n    let current=textureLoad\(sample,p,0\)/);
  assert.ok(source.indexOf('textureDimensions(fallback)') < source.indexOf('textureLoad(fallback'));
  assert.doesNotMatch(source, /clamp\(/);
  assert.equal(createOpticalTemporalDisplayWGSL().includes('fallback'), false);
});
