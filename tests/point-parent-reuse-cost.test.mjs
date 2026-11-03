import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertParentReuseCostOutput } from './helpers/point-parent-reuse-cost.mjs';

const packet = () => new Uint32Array([0x3f800000, 0x50524331, 0xbf800000, 0x50524330]);
test('cost output validates complete per-dispatch roots and markers', () => {
  const roots = assertParentReuseCostOutput(packet(), 2);
  assert.deepEqual([...roots], [0x3f800000, 0xbf800000]);
  assert.deepEqual(assertParentReuseCostOutput(packet(), 2, roots), roots);
});
test('cost validator rejects missing/partial producer, changed roots and completion', () => {
  const expected = assertParentReuseCostOutput(packet(), 2);
  for (let word = 0; word < 4; word++) {
    const bits = packet(); bits[word] = 0x7fc00001;
    assert.throws(() => assertParentReuseCostOutput(bits, 2, expected));
    const wrong = packet(); wrong[word] ^= 1;
    assert.throws(() => assertParentReuseCostOutput(wrong, 2, expected));
  }
  assert.throws(() => assertParentReuseCostOutput(new Uint32Array(4).fill(0x7fc00001), 2));
  assert.throws(() => assertParentReuseCostOutput(packet(), 1));
});
test('cost owner re-poisons before every timed dispatch and validates before recording it', () => {
  const source = readFileSync(new URL('./helpers/point-parent-reuse-cost.mjs', import.meta.url), 'utf8');
  const run = source.slice(source.indexOf('    const run ='), source.indexOf("    await run('original'"));
  assert.ok(run.indexOf('writeBuffer(outputs[arm], 0, poison)') < run.indexOf('beginComputePass'));
  assert.match(run, /copyBufferToBuffer\(outputs\[arm\], 0, read, 16, bytes\)/);
  assert.ok(run.indexOf('assertParentReuseCostOutput') < run.indexOf('values[arm].push(ms)'));
});
