import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createOpticalSampleMomentsWGSL } from '../shaders/webgpu/optical-sample-moments.mjs';

const h = await loadRayTransport('glass'), thinLensCocSource = h.ray.createThinLensCocWGSL();
const code = createOpticalSampleMomentsWGSL({ thinLensCocSource }), range = h.builder.functionRange;
const entry = range(code, 'opticalSampleMomentsMain').text;
const body = name => { const fn = range(code, name).text; return fn.slice(fn.indexOf('{') + 1, -1); };
// Scalar channels execute the actual generated vector arithmetic expressions;
// independent batch sums below are the oracle, not a WGSL/GPU rounding claim.
const mean = new Function('previous', 'value', 'count', body('opticalMomentsMean'));
const m2 = new Function('previous', 'value', 'oldMean', 'newMean', body('opticalMomentsM2'));
const validCount = new Function('previous', 'index', 'f32', body('opticalMomentsPreviousCountValid').replace(/0u/g, '0'));

test('32B settings and 13 bindings implement four full-F32 ping-pong planes with one compute entry', () => {
  assert.match(code, /size:vec2u, sampleIndex:u32, sampleCount:u32,\s+lens:vec4f/);
  assert.deepEqual([...code.matchAll(/@group\(0\) @binding\((\d+)\)/g)].map(m => Number(m[1])), Array.from({ length: 13 }, (_, i) => i));
  assert.equal((code.match(/texture_storage_2d<rgba32float,write>/g) ?? []).length, 4);
  assert.equal((code.match(/@compute\b/g) ?? []).length, 1);
  assert.equal(range(code, 'thinLensCocRadius').text, range(thinLensCocSource, 'thinLensCocRadius').text);
  for (const name of ['momentsSampleColor', 'momentsHit0', 'momentsHit2', 'momentsPreviousMean', 'momentsPreviousM2',
    'momentsPreviousGuide', 'momentsPreviousCoverage', 'momentsDemand', 'momentsOutMean', 'momentsOutM2', 'momentsOutGuide', 'momentsOutCoverage'])
    assert.ok(entry.includes(`textureDimensions(${name})`), name);
  assert.doesNotMatch(code, /fallback|postColor|historyValid|Math.random|@group\([1-9]/);
});

test('absence clears all outputs and returns before any source/history read; first sample ignores poison history', () => {
  const demand = entry.indexOf('textureLoad(momentsDemand'), source = entry.indexOf('textureLoad(momentsSampleColor');
  assert.ok(entry.indexOf('opticalMomentsZero(pixel)') < demand && demand < source);
  assert.match(entry.slice(demand, source), /&1u\)==0u\)\{return;\}/);
  const resetBranch = entry.indexOf('if(momentsSettings.sampleIndex>0u)');
  for (const name of ['Mean', 'M2', 'Guide', 'Coverage']) assert.ok(entry.indexOf(`textureLoad(momentsPrevious${name}`) > resetBranch);
  assert.equal((body('opticalMomentsZero').match(/textureStore\(/g) ?? []).length, 4);
  assert.match(entry, /var mean=vec4f\(color,1.0\)/);
  assert.match(entry, /var m2=vec4f\(0.0,0.0,0.0,radius\)/);
  assert.match(entry, /sampleCount<4u\|\|momentsSettings.sampleCount>4096u\|\|momentsSettings.sampleCount%4u!=0u/);
  assert.match(entry, /sampleIndex>=momentsSettings.sampleCount/);
});

test('strict count identity, finite material/radiance checks and hit-only normal normalization fail closed', () => {
  for (const n of [1, 2, 63, 4095]) {
    assert.equal(validCount(n, n, Number), true);
    for (const bad of [0, n - .5, n + 1, NaN, Infinity]) assert.equal(validCount(bad, n, Number), false);
  }
  assert.equal(validCount(0, 0, Number), false);
  assert.match(entry, /textureLoad\(momentsSampleColor,pixel,0\).rgb/);
  assert.doesNotMatch(entry, /color\.a|momentsSampleColor[^;]*\.w/);
  assert.match(entry, /all\(abs\(color\)<=vec3f\(65504.0\)\)/);
  assert.match(entry, /floor\(h2.z\)!=h2.z/); assert.match(entry, /floor\(h2.w\)!=h2.w/);
  assert.ok(entry.indexOf('if(hit){') < entry.indexOf('unitNormal=h0.xyz*inverseSqrt'));
  assert.match(entry, /var unitNormal=vec3f\(0.0\)/); assert.match(entry, /logDepth=log2\(1000001.0\)/);
  assert.match(entry, /thinLensCocRadius\(h0.w,lens.y,lens.x,lens.w\/lens.z,cosine\)/);
  assert.match(entry, /hit&&\(flags&2u\)!=0u/); assert.match(entry, /hit&&h2.w>=0.0/);
  assert.match(entry, /hit&&h2.y>0.001/); assert.match(entry, /select\(0.0,1.0,!hit\)/);
});

test('actual generated Welford expressions reproduce constant and two-sample empirical moments without fallback counts', () => {
  for (const samples of [Array(16).fill(7), [1, 3], [65504, -65504], [.000244140625, .00048828125]]) {
    let average = samples[0], dispersion = 0;
    for (let i = 1; i < samples.length; i++) {
      const next = mean(average, samples[i], i + 1);
      dispersion = m2(dispersion, samples[i], average, next); average = next;
    }
    const oracleMean = samples.reduce((a, b) => a + b, 0) / samples.length;
    const oracleM2 = samples.reduce((sum, value) => sum + (value - oracleMean) ** 2, 0);
    assert.equal(average, oracleMean); assert.equal(dispersion, oracleM2);
  }
  assert.equal(mean(1, 3, 2), 2); assert.equal(m2(0, 3, 1, 2), 2);
  assert.match(entry, /let count=oldMean.w\+1.0/);
  assert.match(entry, /oldM2.w\+\(radius-oldM2.w\)\/count/);
  assert.match(entry, /guide=oldGuide\+\(vec4f\(unitNormal,logDepth\)-oldGuide\)\/count/);
  assert.match(entry, /fractions=oldCoverage\+\(coverage-oldCoverage\)\/count/);
  // M2 is retained unnormalized. Correlated quartets do not justify an
  // unbiased variance-of-mean estimate from M2/(n*(n-1)).
  assert.doesNotMatch(entry, /m2\s*\/|dispersion\s*\/|count\s*\*\s*\(count-1/);
});

test('factory does not mutate the supplied helper or accept extra resource/entry/helper code', () => {
  assert.equal(h.ray.createThinLensCocWGSL(), thinLensCocSource);
  assert.ok(code.startsWith(thinLensCocSource));
  for (const value of [undefined, null, '', 'fn other() {}', thinLensCocSource + '\nfn extra() {}',
    thinLensCocSource + '\n@group(0) @binding(99) var extra:texture_2d<f32>;'])
    assert.throws(() => createOpticalSampleMomentsWGSL({ thinLensCocSource: value }));
});
