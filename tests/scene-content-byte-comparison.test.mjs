import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Expose the actual private helper only in this isolated test context.
const source = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
const scope = vm.createContext({window: {}});
vm.runInContext(source.replace('  function getRayLodConfig()',
  '  window.compareContentForTest = equalContentBytes;\n  function getRayLodConfig()'), scope);
const compare = scope.window.compareContentForTest;

test('exact content comparison covers aligned words, byte tails and unaligned views', () => {
  for (let length = 0; length <= 65; length++) {
    for (let offsetA = 0; offsetA < 4; offsetA++) {
      for (let offsetB = 0; offsetB < 4; offsetB++) {
        const a = new Uint8Array(new ArrayBuffer(length + 8), offsetA, length);
        const b = new Uint8Array(new ArrayBuffer(length + 8), offsetB, length);
        for (let i = 0; i < length; i++) a[i] = b[i] = (i * 37) & 255;
        assert.equal(compare(a, b), true);
        for (let i = 0; i < length; i++) {
          b[i] ^= 1;
          assert.equal(compare(a, b), false, `${length}/${offsetA}/${offsetB}/${i}`);
          b[i] ^= 1;
        }
        assert.equal(compare(a, b), true);
      }
    }
  }
});

test('content comparison preserves NaN payload and signed-zero distinctions', () => {
  const a = new Uint32Array([0x7fc00001, 0x80000000, 0x7f800000, 0xff800000]);
  const b = a.slice();
  const bytes = words => new Uint8Array(words.buffer);
  assert.equal(compare(bytes(a), bytes(b)), true);
  for (const [index, replacement] of [[0, 0x7fc00002], [1, 0], [2, 0xff800000]]) {
    const original = b[index];
    b[index] = replacement;
    assert.equal(compare(bytes(a), bytes(b)), false);
    b[index] = original;
  }
});
