import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { SOLAR_QUERY_CHANNELS, instrumentSolarQueries } from '../rhi/specular-solar-counters.mjs';
import { summarizeSpecularQueries } from '../rhi/specular-query-counters.mjs';

const archive = JSON.parse(readFileSync(new URL('../docs/evidence/star-hash-20261105-records.json', import.meta.url), 'utf8'));
const source = archive.plan.skyOriginalSource;
const options = { width: 788, height: 559 };
const channels = ['skyCalls', 'bodyBlockedSkyCalls', 'starFieldCalls', 'atmosphereSegments',
  'opticalSunQueries', 'globalMarchIterations', 'pointHeightSamples'];
const entry = '@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';

test('pins the entire archived original Solar source independently with SHA256', () => {
  assert.equal(source.length, 92410);
  assert.equal(createHash('sha256').update(source).digest('hex'),
    'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f');
  assert.deepEqual(SOLAR_QUERY_CHANNELS, channels);
  assert.ok(Object.isFrozen(SOLAR_QUERY_CHANNELS));
  assert.throws(() => { SOLAR_QUERY_CHANNELS[0] = 'changed'; }, TypeError);
});

test('adds exactly seven counters at the specified entries, visibility and root loop', () => {
  const result = instrumentSolarQueries(source, options);
  assert.equal(result.wordsPerPixel, 8);
  assert.deepEqual(result.channels, channels);
  result.channels[0] = 'changed';
  assert.deepEqual(instrumentSolarQueries(source, options).channels, channels);
  assert.equal(result.code.match(/airQueryIncrement\(\du\);/g).length, 7);
  for (const [name, channel] of [
    ['getSkyColorInternal', 0], ['getStarField', 2], ['integrateAtmosphereSegment', 3],
    ['opticalDepthToSun', 4], ['pointHeightSample', 6],
  ]) assert.match(result.code, new RegExp(`fn ${name}\\([^{}]*\\)\\s*(?:->[^{}]+)?\\{\\n  airQueryIncrement\\(${channel}u\\);`));
  assert.ok(result.code.includes('  let skyVisible = select(1.0, 0.0, bodyBlockRay > 0.0);\n  if (skyVisible == 0.0) { airQueryIncrement(1u); }'));
  const root = result.code.slice(result.code.indexOf('fn intersectGlobalReliefDistance('),
    result.code.indexOf('\nfn intersectSphere('));
  assert.match(root, /for \(var i = 0; i < stepLimit; i = i \+ 1\) \{\n  airQueryIncrement\(5u\);/);
  assert.equal(result.code.match(/@compute\b/g).length, 1);
  assert.equal(result.code.match(/\bfn specularMain\(/g).length, 1);
  assert.doesNotMatch(result.code, /\batomic\w*\b/);
});

test('stripping counters and unwrapping restores every original byte and early return', () => {
  const { code } = instrumentSolarQueries(source, options);
  const start = code.indexOf(source.slice(0, 100));
  const end = code.lastIndexOf('\n@compute');
  assert.ok(start > 0 && end > start);
  const recovered = code.slice(start, end)
    .replace('\n  if (skyVisible == 0.0) { airQueryIncrement(1u); }', '')
    .replace(/\n  airQueryIncrement\(\du\);/g, '')
    .replace('fn airQueryOriginalMain(gid: vec3u) {', entry);
  assert.equal(recovered, source);
  const wrapper = code.slice(end);
  const reset = wrapper.indexOf('airQueryCounts = array<u32, 7>(0u, 0u, 0u, 0u, 0u, 0u, 0u);');
  const guard = wrapper.indexOf('if (gid.z');
  const call = wrapper.indexOf('airQueryOriginalMain(gid);');
  const store = wrapper.indexOf('airQueryRecords[index].words = array<u32, 8>(0x41515259u,');
  assert.ok(reset > 0 && reset < guard && guard < call && call < store);
  assert.equal(wrapper.match(/return;/g).length, 1);
  assert.match(wrapper, /gid\.z != 0u \|\| gid\.x >= glassTile\.extent\.x \|\| gid\.y >= glassTile\.extent\.y/);
  assert.match(wrapper, /u32\(pixel\.x\) >= dims\.x \|\| u32\(pixel\.y\) >= dims\.y/);
  assert.match(wrapper, /u32\(pixel\.x\) >= 788u \|\| u32\(pixel\.y\) >= 559u/);
  assert.match(wrapper, /let pixel = glassTilePixel\(gid\);/);
  assert.match(wrapper, /let index = u32\(pixel\.y\) \* 788u \+ u32\(pixel\.x\);/);
  assert.doesNotMatch(wrapper, /glassTileRecordIndex|isSpecular|applyReflection/);
  assert.match(code, /var<private> airQueryCounts: array<u32, 7>;/);
  assert.match(code, /if \(airQueryCounts\[channel\] != 0xffffffffu\) \{\s*airQueryCounts\[channel\] \+= 1u;/);
});

test('rejects changed source, foreign bindings/names, repeat instrumentation and stages', () => {
  for (const [before, after] of [
    ['fn getSkyColorInternal(', 'fn getSkyColorChanged('],
    ['fn getStarField(', 'fn getStarsChanged('],
    ['fn integrateAtmosphereSegment(', 'fn integrateChanged('],
    ['fn opticalDepthToSun(', 'fn opticalChanged('],
    ['fn pointHeightSample(', 'fn pointChanged('],
    ['i < stepLimit', 'i <= stepLimit'],
    ['bodyBlockRay > 0.0', 'bodyBlockRay >= 0.0'],
    ['@workgroup_size(8, 8)', '@workgroup_size(8, 4)'],
    ['gid.xy + glassTile.origin', 'gid.xy'],
    ['return tNext;', 'return tNext + 0.0;'],
    ['isSpecular < 0.5', 'isSpecular < 0.4'],
  ]) {
    assert.ok(source.includes(before), `Mutation anchor missing: ${before}`);
    assert.throws(() => instrumentSolarQueries(source.replace(before, after), options), /drift/);
  }
  // Same-length drift independently exercises the hash, not just the length pin.
  assert.throws(() => instrumentSolarQueries(source.replace('cameraSunFade', 'cameraSunFadX'), options), /drift/);
  for (const changed of [source + '\n', source + entry, source.replaceAll('\n', '\r\n'), '', 'fn otherStage() {}']) {
    assert.throws(() => instrumentSolarQueries(changed, options), /drift/);
  }
  for (const prefix of ['@group(3) ', '@group ( 3 ) ', 'var airQueryForeign: u32; ']) {
    assert.throws(() => instrumentSolarQueries(prefix + source, options), /group3|transform/);
  }
  assert.throws(() => instrumentSolarQueries(instrumentSolarQueries(source, options).code, options), /transform/);
});

test('validates dimensions and the 64MiB record budget before source work', () => {
  for (const [width, height] of [[0, 1], [1, -1], [1.5, 2], [NaN, 1], [Infinity, 1],
    [1, undefined], ['2', 1], [2 ** 21 + 1, 1], [2 ** 21, 2], [Number.MAX_SAFE_INTEGER, 2]]) {
    assert.throws(() => instrumentSolarQueries(source, { width, height }), RangeError);
  }
  assert.throws(() => instrumentSolarQueries(source), RangeError);
  for (const bad of [null, undefined, {}, new Uint8Array()]) {
    assert.throws(() => instrumentSolarQueries(bad, options), TypeError);
  }
  assert.equal(instrumentSolarQueries(source, { width: 2 ** 21, height: 1 }).wordsPerPixel, 8);
  assert.ok(instrumentSolarQueries(source, { width: 1, height: 1 }).code.includes('pixel.y) * 1u'));
});

test('independent tiled CPU enumeration proves global rows do not alias scratch rows', () => {
  const { width, height } = options;
  const visits = new Uint8Array(width * height);
  let padded = 0;
  for (let ty = 0; ty < height; ty += 192) {
    for (let tx = 0; tx < width; tx += 256) {
      const tileWidth = Math.min(256, width - tx), tileHeight = Math.min(192, height - ty);
      for (let y = 0; y < Math.ceil(tileHeight / 8) * 8; y++) {
        for (let x = 0; x < Math.ceil(tileWidth / 8) * 8; x++) {
          if (x >= tileWidth || y >= tileHeight) { padded++; continue; }
          visits[(ty + y) * width + tx + x]++;
        }
      }
    }
  }
  assert.ok(visits.every(value => value === 1));
  assert.ok(padded > 0);
});

test('records interoperate with shared summary, missing-marker and saturation gates', () => {
  const bytes = new Uint8Array(64), view = new DataView(bytes.buffer);
  assert.throws(() => summarizeSpecularQueries(bytes, 2, 1, SOLAR_QUERY_CHANNELS), { code: 'AIR_QUERY_COUNTER_COVERAGE' });
  for (let pixel = 0; pixel < 2; pixel++) view.setUint32(pixel * 32, 0x41515259, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, 1, true);
  view.setUint32(12, 2, true);
  const summary = summarizeSpecularQueries(bytes, 2, 1, SOLAR_QUERY_CHANNELS);
  assert.deepEqual(summary.channels.map(channel => channel.name), channels);
  assert.deepEqual(summary.channels.slice(0, 3).map(channel => channel.total), [2, 1, 2]);
  assert.equal(summary.channels[6].total, 0);
  for (let channel = 0; channel < 7; channel++) {
    view.setUint32(36 + channel * 4, 0xffffffff, true);
    assert.throws(() => summarizeSpecularQueries(bytes, 2, 1, SOLAR_QUERY_CHANNELS), { code: 'AIR_QUERY_COUNTER_SATURATION' });
    view.setUint32(36 + channel * 4, 0, true);
  }
  view.setUint32(32, 0, true);
  assert.throws(() => summarizeSpecularQueries(bytes, 2, 1, SOLAR_QUERY_CHANNELS), { code: 'AIR_QUERY_COUNTER_COVERAGE' });
});
