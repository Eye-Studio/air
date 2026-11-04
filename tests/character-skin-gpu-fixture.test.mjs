import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { buildCharacterSkinFixture } from '../tools/stage-character-skin-qa.mjs';

test('authored fixture uses original CPU matrices, distinct animated poses and an exact threshold control', async () => {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const b = await buildCharacterSkinFixture();
  assert.equal(globalThis.window, previousWindow); assert.equal(globalThis.document, previousDocument);
  assert.deepEqual(b.fixture.cases.map(c => c.name), ['idle', 'run', 'jump', 'threshold']);
  const digests = new Set();
  for (const c of b.fixture.cases) {
    for (const kind of ['positions', 'normals']) {
      const bytes = b.files[`${c.name}-${kind}.bin`];
      assert.equal(bytes.length, c.vertices * 12);
      assert.ok(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4).every(Number.isFinite));
    }
    if (c.name !== 'threshold') {
      assert.equal(c.vertices, 65691);
      assert.ok(c.hostMatrixRounding.maxPos < 1e-6);
      digests.add(b.fixture.files[`${c.name}-positions.bin`]);
    }
  }
  assert.equal(digests.size, 3, 'Do not compare three labels of the same bind pose');
  const control = b.files['threshold-bind.bin'];
  assert.equal(control.readUInt32LE(12), 2, 'F32(1e-4) must be skipped; weight1 active');
  for (const [name, bytes] of Object.entries(b.files)) {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), b.fixture.files[name]);
  }
});
test('manual GPU page parses and guards every poisoned output before bounded cleanup', async () => {
  const html = await readFile(new URL('./character-skin-gpu.html', import.meta.url), 'utf8');
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script));
  assert.match(script, /button.addEventListener\('click'/);
  assert.match(script, /fill\(NaN\)/);
  assert.match(script, /position<=f.tolerances.position&&normal<=f.tolerances.normal/);
  assert.match(script, /getCompilationInfo/);
  assert.match(script, /Promise.allSettled\(\[...maps\]\)/);
  assert.match(script, /device\?\.destroy\(\)/);
  assert.doesNotMatch(script, /requestAnimationFrame|setInterval/);
});
