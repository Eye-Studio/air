import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { SPECULAR_QUERY_CHANNELS, SPECULAR_RETRY_CHANNELS, instrumentSpecularQueries, summarizeSpecularQueries } from '../rhi/specular-query-counters.mjs';

const capturePath = process.env.AIR_SPECULAR_CAPTURE_SMOKE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const capture = existsSync(capturePath) ? decodeSpecularCapture(readFileSync(capturePath)) : null;
const source = capture?.manifest.stages.find(stage => stage.id === 'specularExpand').code;
const captured = { skip: capture ? false : `Original frame217 capture unavailable: ${capturePath}` };
const channels = ['bodyQueryCalls', 'globalDistanceCalls', 'pointHeightSamples',
  'coarseHeightSamples', 'globalMarchIterations', 'localObbQueries', 'orbitalQueries'];
const retryChannels = [...channels.slice(0, 6), 'overrelaxRejectedIterations'];
const options = { width: 788, height: 559 };
const entry = '@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';

function records(width, height) {
  const bytes = new Uint8Array(width * height * 32);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < width * height; i++) view.setUint32(i * 32, 0x41515259, true);
  return { bytes, view };
}

test('canonical channels are exported frozen and work without a shader transform', () => {
  assert.deepEqual(SPECULAR_QUERY_CHANNELS, channels);
  assert.ok(Object.isFrozen(SPECULAR_QUERY_CHANNELS));
  assert.throws(() => { SPECULAR_QUERY_CHANNELS[0] = 'changed'; }, TypeError);
  const { bytes } = records(1, 1);
  const summary = summarizeSpecularQueries(bytes, 1, 1, SPECULAR_QUERY_CHANNELS);
  assert.deepEqual(summary.channels.map(channel => channel.name), channels);
  assert.deepEqual(SPECULAR_RETRY_CHANNELS, retryChannels);
  assert.ok(Object.isFrozen(SPECULAR_RETRY_CHANNELS));
  assert.throws(() => { SPECULAR_RETRY_CHANNELS[6] = 'changed'; }, TypeError);
  assert.deepEqual(summarizeSpecularQueries(bytes, 1, 1, SPECULAR_RETRY_CHANNELS)
    .channels.map(channel => channel.name), retryChannels);
});

test('rejects unknown counter profiles before transforming source', () => {
  for (const profile of ['unknown', '', null, false, 6, {}]) {
    assert.throws(() => instrumentSpecularQueries('', { ...options, profile }), /Unknown.*profile/);
  }
});

test('actual frame217 pins original bank, exposes ABI and exactly eight insertion sites', captured, () => {
  assert.equal(capture.frame.serial, 217);
  assert.equal(capture.frame.viewWidth, options.width);
  assert.equal(capture.frame.viewHeight, options.height);
  assert.equal(capture.transport.plan.tiles.length, 12);
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859');
  const result = instrumentSpecularQueries(source, options);
  assert.equal(result.wordsPerPixel, 8);
  assert.deepEqual(result.channels, channels);
  assert.equal(result.code.match(/@compute\b/g).length, 1);
  assert.equal(result.code.match(/fn specularMain\(/g).length, 1);
  assert.equal(result.code.match(/airQueryIncrement\(\du\);/g).length, 8);
  for (const [name, channel] of [
    ['intersectGravityBodyHit', 0], ['intersectGlobalReliefDistance', 1],
    ['pointHeightSample', 2], ['globalReliefCoarseHeight', 3],
    ['intersectBox', 5], ['intersectOrbitalTorus', 6], ['intersectOrbitalHoops', 6],
  ]) {
    assert.match(result.code, new RegExp(`fn ${name}\\([^{}]*\\)\\s*(?:->[^{}]+)?\\{\\n  airQueryIncrement\\(${channel}u\\);`));
  }
  assert.match(result.code, /for \(var i = 0; i < stepLimit; i = i \+ 1\) \{\n  airQueryIncrement\(4u\);/);
  assert.doesNotMatch(result.code, /\batomic\w*\b/);
  assert.match(result.code, /@group\(3\) @binding\(0\) var<storage, read_write>/);
});

for (const profile of [undefined, 'march-retry']) {
test(`remove diagnostic additions and recover every original byte including all early returns (${profile ?? 'default'})`, captured, () => {
  const { code } = instrumentSpecularQueries(source, { ...options, profile });
  const start = code.indexOf(source.slice(0, 100));
  const end = code.lastIndexOf('\n@compute');
  assert.ok(start > 0 && end > start);
  const recovered = code.slice(start, end)
    .replace(/\n  airQueryIncrement\(\du\);/g, '')
    .replace('fn airQueryOriginalMain(gid: vec3u) {', entry);
  assert.equal(recovered, source);
  const wrapper = code.slice(end);
  const reset = wrapper.indexOf('airQueryCounts = array<u32, 7>(0u, 0u, 0u, 0u, 0u, 0u, 0u);');
  const guard = wrapper.indexOf('if (gid.z');
  const call = wrapper.indexOf('airQueryOriginalMain(gid);');
  const store = wrapper.indexOf('airQueryRecords[index].words = array<u32, 8>(0x41515259u,');
  assert.ok(reset > 0 && reset < guard && guard < call && call < store);
  assert.equal(wrapper.match(/return;/g).length, 1); // Only the padded/invalid-lane guard.
  assert.match(wrapper, /let pixel = glassTilePixel\(gid\);/);
  assert.match(wrapper, /let index = u32\(pixel.y\) \* 788u \+ u32\(pixel.x\);/);
  assert.doesNotMatch(wrapper, /glassTileRecordIndex|isSpecular|applyReflection/);
  assert.match(code, /var<private> airQueryCounts: array<u32, 7>;/);
  assert.match(code, /if \(airQueryCounts\[channel\] != 0xffffffffu\) \{\s*airQueryCounts\[channel\] \+= 1u;/);
});
}

test('march-retry counts only the exact rejected-overrelax certification branch', captured, () => {
  const baseline = instrumentSpecularQueries(source, options);
  const result = instrumentSpecularQueries(source, { ...options, profile: 'march-retry' });
  assert.deepEqual(result.channels, retryChannels);
  assert.equal(result.wordsPerPixel, 8);
  assert.equal(result.code.match(/airQueryIncrement\(\du\);/g).length, 7);
  assert.equal(result.code.match(/airQueryIncrement\(6u\);/g).length, 1);
  const branch = `if (!retryConservative && GLOBAL_RELIEF_OVERRELAX > 1.0
      && (f * fNext <= 0.0 || abs(f) + abs(fNext) <= rate * (tNext - t) * 1.00001)) {
  airQueryIncrement(6u);
      retryConservative = true;
      continue;
    }`;
  const rootStart = result.code.indexOf('fn intersectGlobalReliefDistance(');
  const rootEnd = result.code.indexOf('\nfn intersectGlobalRelief(', rootStart);
  assert.ok(rootStart >= 0 && rootEnd > rootStart);
  assert.equal(result.code.slice(rootStart, rootEnd).split(branch).length, 2);
  for (const name of ['intersectOrbitalTorus', 'intersectOrbitalHoops']) {
    const start = result.code.indexOf(`fn ${name}(`);
    const end = result.code.indexOf('\nfn ', start + 1);
    assert.ok(start >= 0 && end > start);
    assert.doesNotMatch(result.code.slice(start, end), /airQueryIncrement/);
  }
  const stripCounts = code => code.replace(/\n  airQueryIncrement\(\du\);/g, '');
  assert.equal(stripCounts(result.code), stripCounts(baseline.code));
  assert.equal(result.code.slice(result.code.lastIndexOf('\n@compute')),
    baseline.code.slice(baseline.code.lastIndexOf('\n@compute')));
  assert.deepEqual(instrumentSpecularQueries(source, { ...options, profile: undefined }), baseline);
});

test('rejects changed functions, loops, entry, group3, repeat transform and foreign stages', captured, () => {
  for (const changed of [
    source.replace('fn intersectBox(', 'fn renamedBox('),
    source.replace('i < stepLimit', 'i <= stepLimit'),
    source.replace('isSpecular < 0.5', 'isSpecular < 0.4'),
    source.replace('@workgroup_size(8, 8)', '@workgroup_size(8, 4)'),
    source.replace('return tNext;', 'return tNext + 0.0;'),
    source.replace('gid.xy + glassTile.origin', 'gid.xy'),
    source + '\n', source + entry,
  ]) assert.throws(() => instrumentSpecularQueries(changed, options), /drift/);
  assert.throws(() => instrumentSpecularQueries('@group ( 3 ) ' + source, options), /group3/);
  assert.throws(() => instrumentSpecularQueries(instrumentSpecularQueries(source, options).code, options), /transform/);
  for (const stage of capture.manifest.stages.filter(stage => stage.id !== 'specularExpand')) {
    assert.throws(() => instrumentSpecularQueries(stage.code, options), /drift/);
  }
});

test('independent CPU 8x8 tile enumeration: every original pixel once, no padded writes', captured, () => {
  const counts = new Uint8Array(options.width * options.height);
  let padded = 0;
  for (const tile of capture.transport.plan.tiles) {
    for (let y = 0; y < tile.workgroupsY * 8; y++) {
      for (let x = 0; x < tile.workgroupsX * 8; x++) {
        if (x >= tile.width || y >= tile.height) { padded++; continue; }
        // glassTilePixel uses original tile origin, not scratch record index.
        const px = tile.x + x, py = tile.y + y;
        assert.ok(px < options.width && py < options.height);
        counts[py * options.width + px]++;
      }
    }
  }
  assert.ok(counts.every(value => value === 1));
  assert.ok(padded > 0);
});

test('summary totals, histogram, zero paths, maximum valid value and unaligned Uint8Array', () => {
  const { bytes, view } = records(3, 2);
  for (const [pixel, value] of [0, 1, 2, 3, 4, 0xfffffffe].entries()) view.setUint32(pixel * 32 + 4, value, true);
  const unaligned = new Uint8Array(bytes.length + 3);
  unaligned.set(bytes, 1);
  const summary = summarizeSpecularQueries(unaligned.subarray(1, 1 + bytes.length), 3, 2, channels);
  assert.equal(summary.pixelCount, 6);
  assert.equal(summary.channels[0].total, 0xfffffffe + 10);
  assert.equal(summary.channels[0].nonzero, 5);
  assert.equal(summary.channels[0].max, 0xfffffffe);
  assert.deepEqual(summary.channels[0].log2Histogram.slice(0, 4), [1, 1, 2, 1]);
  assert.equal(summary.channels[0].log2Histogram[32], 1);
  assert.equal(summary.channels[1].total, 0);
  assert.equal(summary.channels[1].log2Histogram[0], 6);
  assert.equal(summary.channels.length, 7);
  assert.ok(JSON.stringify(summary).length < 3000);
  assert.doesNotMatch(JSON.stringify(summary), /counterBytes|raw|buffer/);
});

test('coverage code detects omitted pass/clear, wrong marker, and late missing pixels', () => {
  const { bytes, view } = records(17, 1);
  view.setUint32(16 * 32, 0, true);
  assert.throws(() => summarizeSpecularQueries(bytes, 17, 1, channels),
    error => error.code === 'AIR_QUERY_COUNTER_COVERAGE' && /1\/17/.test(error.message));
  view.setUint32(16 * 32, 0x41515258, true);
  assert.throws(() => summarizeSpecularQueries(bytes, 17, 1, channels), { code: 'AIR_QUERY_COUNTER_COVERAGE' });
  bytes.fill(0); // Owner must clear before EVERY run, including omitted-Expand control.
  assert.throws(() => summarizeSpecularQueries(bytes, 17, 1, channels),
    error => error.code === 'AIR_QUERY_COUNTER_COVERAGE' && /17\/17/.test(error.message));
});

test('rejects saturation in every channel, including final pixel, with distinct code', () => {
  for (let channel = 0; channel < 7; channel++) {
    const { bytes, view } = records(2, 1);
    view.setUint32(32 + 4 + channel * 4, 0xffffffff, true);
    assert.throws(() => summarizeSpecularQueries(bytes, 2, 1, channels), { code: 'AIR_QUERY_COUNTER_SATURATION' });
  }
});

test('summary truncation, oversized readback and malformed arguments are not coverage errors', () => {
  const { bytes } = records(1, 1);
  for (const bad of [bytes.subarray(0, 31), new Uint8Array(33), null, new Uint32Array(8)]) {
    assert.throws(() => summarizeSpecularQueries(bad, 1, 1, channels),
      error => error.code !== 'AIR_QUERY_COUNTER_COVERAGE');
  }
  for (const names of [[], channels.slice(1), Array(7).fill('duplicate'), [...channels.slice(1), 'x'.repeat(65)]]) {
    assert.throws(() => summarizeSpecularQueries(bytes, 1, 1, names), TypeError);
  }
  for (const [width, height] of [[0, 1], [1, -1], [1.5, 2], [NaN, 2], [2 ** 21, 2]]) {
    assert.throws(() => summarizeSpecularQueries(bytes, width, height, channels), RangeError);
    assert.throws(() => instrumentSpecularQueries('', { width, height }), RangeError);
  }
  assert.throws(() => instrumentSpecularQueries(null, options), TypeError);
});

test('full frame summary remains bounded and validates all 440492 completion markers', () => {
  const { bytes, view } = records(options.width, options.height);
  const summary = summarizeSpecularQueries(bytes, options.width, options.height, channels);
  assert.equal(summary.pixelCount, 440492);
  assert.ok(JSON.stringify(summary).length < 3000);
  view.setUint32(bytes.length - 32, 0, true);
  assert.throws(() => summarizeSpecularQueries(bytes, options.width, options.height, channels),
    { code: 'AIR_QUERY_COUNTER_COVERAGE' });
});
