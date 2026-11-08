import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { decodeHalf } from './dof-prefilter-gpu.mjs';

// Offline acceptance of captured bytes, not another GPU run or game FPS test.
export async function verifyOpticalLiveReadbacks(directory) {
  assert.ok(isAbsolute(directory));
  const report = JSON.parse(await readFile(join(directory, 'report.json')));
  assert.equal(report.executionPassed, true);
  assert.deepEqual(report.size, [96, 64]);
  assert.equal(report.frames, 74);
  assert.equal(report.freshTransport, true);
  assert.equal(report.retainedHdrInputs, false);
  assert.deepEqual(report.errors, []);
  const get = async name => {
    const bytes = await readFile(join(directory, name)), pin = report.pins[name];
    assert.ok(pin, `Missing capture pin: ${name}`);
    assert.equal(bytes.length, pin.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    return bytes;
  };
  const pixels = 96 * 64, samples = await get('static-samples.bin');
  assert.equal(samples.length, 64 * pixels * 8);
  const reference = new Float64Array(pixels * 3);
  // Frame one intentionally seeds full reactivity; frame two starts the mean.
  for (let frame = 1; frame < 64; frame++) for (let i = 0; i < pixels; i++) for (let c = 0; c < 3; c++) {
    const value = decodeHalf(samples.readUInt16LE((frame * pixels + i) * 8 + c * 2));
    assert.ok(Number.isFinite(value)); reference[i * 3 + c] += value / 63;
  }
  let maxMeanError = 0;
  for (const record of report.records.filter(r => r.maskPixels !== null)) {
    const frame = record.frame, mean = await get(`frame${frame}-mean.bin`), display = await get(`frame${frame}-display.bin`), sample = await get(`frame${frame}-sample.bin`);
    assert.equal(mean.length, pixels * 16); assert.equal(display.length, pixels * 8); assert.equal(sample.length, pixels * 8);
    for (let i = 0; i < pixels; i++) {
      const count = mean.readFloatLE(i * 16 + 12);
      assert.ok(Number.isFinite(count) && count >= 1 && count <= 64);
      if (frame <= 64) assert.equal(count, frame === 1 ? 1 : frame - 1);
      if (frame === 73) assert.equal(count, 1, 'Optics epoch must start fresh');
      assert.equal(display.readUInt16LE(i * 8 + 6), sample.readUInt16LE(i * 8 + 6), 'Display preserves current packed alpha');
      for (let c = 0; c < 3; c++) {
        const value = mean.readFloatLE(i * 16 + c * 4), word = display.readUInt16LE(i * 8 + c * 2), shown = decodeHalf(word);
        assert.ok(Number.isFinite(value) && value >= 0 && Number.isFinite(shown));
        const lower = decodeHalf(Math.max(0, word - 1)), upper = decodeHalf(Math.min(0x7bff, word + 1));
        assert.ok(value >= lower && value <= upper, 'Display RGB must be the adjacent-F16 quantization of the HDR mean');
        if (frame === 64) {
          const error = Math.abs(value - reference[i * 3 + c]); maxMeanError = Math.max(maxMeanError, error);
          // Standard forward error bound for 63 positive F32 mean updates.
          assert.ok(error <= 64 * 2 ** -23 * Math.max(1, reference[i * 3 + c]));
        }
      }
    }
  }
  assert.equal(maxMeanError, report.maxMeanError);
  let timing = null;
  if (report.timestamp) {
    const bytes = await get('timestamps.bin'), ms = [];
    assert.equal(bytes.length, 74 * 256);
    for (let f = 0; f < 74; f++) {
      const begin = bytes.readBigUInt64LE(f * 256), end = bytes.readBigUInt64LE(f * 256 + 8);
      assert.ok(end >= begin); if (f >= 8) ms.push(Number(end - begin) / 1e6);
    }
    ms.sort((a, b) => a - b);
    timing = { samples: ms.length, medianMs: ms[ms.length >> 1], p95Ms: ms[Math.floor(ms.length * .95)], scope: '96x64 whole optical graph, excludes presentation/readback; not game FPS' };
  }
  assert.equal(report.afterDispose.retainedBytes, 0);
  return { verified: true, frames: 74, maxMeanError, timing, ordinaryAccepted: false, performanceAccepted: false };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyOpticalLiveReadbacks(process.argv[2]).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => { console.error(error); process.exitCode = 1; });
}
