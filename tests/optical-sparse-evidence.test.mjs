import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
async function archive(mode) {
  const root = new URL(`../docs/evidence/optical-sparse-${mode}-20261108/`, import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root)));
  async function load(name) {
    const pin = index.artifacts[name]; assert.ok(pin, name);
    const url = new URL(pin.file, root); assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
    const raw = pin.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
  }
  return { root, index, load, report: JSON.parse(await load('report.json')) };
}

test('actual sparse captures authenticate current shared sources without ordinary/image/FPS claims', async () => {
  for (const mode of ['dense', 'all', 'empty', 'provenance']) {
    const { root, index, load, report } = await archive(mode);
    assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
    for (const name of Object.keys(index.artifacts)) await load(name);
    for (const [path, pin] of Object.entries(index.sources)) {
      const saved = await readFile(new URL(pin.file, root)), current = await readFile(new URL('../' + path, import.meta.url));
      assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
      await assertRequalifiedOpticalSource(path, current, saved);
    }
  }
});

test('full physical selection is byte-exact; empty selection preserves all central guides but never physical counts', async () => {
  const dense = await archive('dense'), all = await archive('all'), empty = await archive('empty');
  for (const run of [dense, all, empty]) {
    assert.equal(run.report.frames, 74); assert.equal(run.report.afterDispose.retainedBytes, 0);
    assert.deepEqual(run.report.records.map(r => r.frame), Array.from({ length: 74 }, (_, i) => i + 1));
  }
  assert.equal(all.report.baselineComparison.byteExactReadbacks, 105); assert.equal(all.report.baselineComparison.sampleFrames, 74);
  assert.equal(all.report.before.budgetBytes - dense.report.before.budgetBytes, 12 * 8 * 4);
  assert.equal(empty.report.baselineComparison.byteExactReadbacks, 60); assert.equal(empty.report.baselineComparison.sampleFrames, 0);
  for (let frame = 1; frame <= 74; frame++) assert.equal(all.report.records[frame - 1].sampleSha256, dense.report.records[frame - 1].sampleSha256);
  const rawKeys = Object.keys(dense.index.artifacts).filter(key => /^frame\d+-(sample|guide|normal|motion|mask|mean|display)\.bin$/.test(key));
  assert.equal(rawKeys.length, 105); let guideComparisons = 0;
  for (const key of rawKeys) {
    assert.deepEqual(await all.load(key), await dense.load(key));
    if (/-((guide)|(normal)|(motion)|(mask))\.bin$/.test(key)) {
      assert.deepEqual(await empty.load(key), await dense.load(key)); guideComparisons++;
    }
  }
  assert.equal(guideComparisons, 60);
  const captured = empty.report.records.filter(r => r.maskPixels !== null);
  const frames = [1, 4, 16, 32, 64, ...Array.from({ length: 10 }, (_, i) => 65 + i)];
  assert.deepEqual(captured.map(r => r.frame), frames);
  for (const role of ['mean', 'display']) assert.deepEqual(Object.keys(empty.index.artifacts)
    .filter(key => new RegExp(`^frame\\d+-${role}\\.bin$`).test(key)).map(key => Number(/^frame(\d+)/.exec(key)[1])).sort((a, b) => a - b), frames);
  for (const record of captured) {
    const mean = await empty.load(`frame${record.frame}-mean.bin`), display = await empty.load(`frame${record.frame}-display.bin`);
    for (let i = 0; i < 96 * 64; i++) for (let c = 0; c < 4; c++) {
      assert.equal(mean.readFloatLE(i * 16 + c * 4), 0);
      assert.equal(decodeHalf(display.readUInt16LE(i * 8 + c * 2)), [2, 4, 8, 13][c]);
    }
  }
});

test('owned and borrowed sparse histories independently reconstruct mixed physical/absent/poison controls', async () => {
  const { load, report } = await archive('provenance'); assert.equal(report.records.length, 16);
  const ids = ['cold-empty', 'left-first', 'hold-no-sample', 'right-first', 'left-second', 'reject-left-empty', 'left-restart', 'invalid-present'];
  const demands = [[0, 0], [1, 0], [0, 0], [0, 1], [1, 0], [0, 0], [1, 0], [1, 0]];
  for (const mode of ['owned', 'borrowed']) {
    const records = report.records.filter(r => r.guideHistory === mode); assert.deepEqual(records.map(r => r.id), ids);
    let old = [[0, 0, 0, 0], [0, 0, 0, 0]], oldReactive = [false, false];
    for (let frame = 0; frame < ids.length; frame++) {
      const id = ids[frame], mean = await load(`${mode}-${id}-mean.bin`), display = await load(`${mode}-${id}-display.bin`), sample = await load(`${mode}-${id}-sample.bin`);
      assert.deepEqual(records[frame].demand, demands[frame]);
      const expected = [], nextReactive = [];
      for (let side = 0; side < 2; side++) {
        const value = Array.from({ length: 4 }, (_, c) => sample.readFloatLE(side * 8 * 16 + c * 4));
        const present = demands[frame][side], valid = value.every(Number.isFinite), rejected = frame === 5 && side === 0 || present && !valid;
        const prior = !rejected && !oldReactive[side] ? old[side] : [0, 0, 0, 0];
        expected[side] = present && valid ? [...value.slice(0, 3).map((v, c) => (prior[c] * prior[3] + v) / (prior[3] + 1)), prior[3] + 1]
          : rejected ? [0, 0, 0, 0] : prior.slice();
        nextReactive[side] = rejected;
      }
      for (let i = 0; i < 16 * 8; i++) {
        const side = i % 16 < 8 ? 0 : 1, value = Array.from({ length: 4 }, (_, c) => sample.readFloatLE(i * 16 + c * 4));
        for (let c = 0; c < 4; c++) assert.equal(mean.readFloatLE(i * 16 + c * 4), expected[side][c]);
        for (let c = 0; c < 3; c++) assert.equal(decodeHalf(display.readUInt16LE(i * 8 + c * 2)), expected[side][3] ? expected[side][c] : [20, 24, 28][c]);
        assert.equal(decodeHalf(display.readUInt16LE(i * 8 + 6)), demands[frame][side] && value.every(Number.isFinite) ? value[3] : 13);
      }
      old = expected; oldReactive = nextReactive;
    }
  }
});
