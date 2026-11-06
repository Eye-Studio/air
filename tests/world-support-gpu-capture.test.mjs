import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { worldSupportGpuCapture, analyzeWorldSupportGpu } from '../tools/world-support-gpu-capture.mjs';
const pixel = words => {
  const bytes = Buffer.alloc(8);
  words.forEach((v, i) => bytes.writeUInt16LE(v, i * 2));
  return bytes;
};
test('containment observer counts exact flags, not rounded field comparisons', () => {
  const result = analyzeWorldSupportGpu(Buffer.concat([
    pixel([0x3c00, 0, 0x3c00, 0x3c00]), pixel([0x4000, 0x3c00, 0, 0x3c00]),
  ]), 2, 1, 2);
  assert.equal(result.escaped, 1);
  assert.equal(result.coverageComplete, false);
  assert.equal(result.selectionContained, false);
  const incomplete = analyzeWorldSupportGpu(pixel([0x3c00, 0, 0x3c00, 0x3c00]), 1, 1);
  assert.equal(incomplete.escaped, 0);
  assert.equal(incomplete.coverageComplete, false);
  assert.equal(incomplete.selectionContained, false);
  assert.deepEqual(result.cases, [{ index: 0, samples: 1, escaped: 0 }, { index: 1, samples: 1, escaped: 1 }]);
});
test('observer rejects missing publication, nonfinite fields, altered case order, invalid flags and extents', () => {
  for (const words of [[0, 0, 0x3c00, 0], [0x7e00, 0, 0x3c00, 0x3c00], [0, 0x3c00, 0x3c00, 0x3c00],
    [0, 0, 0x4000, 0x3c00], [0, 0, 0x3800, 0x3c00]]) {
    assert.throws(() => analyzeWorldSupportGpu(pixel(words), 1, 1), /Invalid world support pixel/);
  }
  for (const args of [[null, 1, 1], [Buffer.alloc(8), 0, 1], [Buffer.alloc(8), 2, 1], [Buffer.alloc(8), 1, 1, 0],
    [Buffer.from(new SharedArrayBuffer(8)), 1, 1]]) assert.throws(() => analyzeWorldSupportGpu(...args), /extent/);
  assert.throws(() => worldSupportGpuCapture(null, null, { negativeControl: 'yes' }), /Boolean negative control/);
});
const path = process.env.AIR_WORLD_SUPPORT_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
test('diagnostic changes only Compose source/layout access and publication metadata, not resource data',
  { skip: !existsSync(path) && 'Retained217 capture absent' }, async () => {
    const input = readFileSync(path), hash = bytes => createHash('sha256').update(bytes).digest('hex');
    const beforeHash = hash(input), { builder } = await loadRayTransport('specular');
    const output = worldSupportGpuCapture(input, builder.functionRange), decode = bytes => {
      const size = bytes.readUInt32LE(8);
      return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
    };
    assert.equal(hash(input), beforeHash);
    assert.equal(hash(output), '269885e30c60534f313228cb4715d4eb1204f87fc51f70664c37fe79f5b918c1');
    const before = decode(input), after = decode(output);
    assert.deepEqual(after.payload, before.payload);
    for (let i = 0; i < 4; i++) assert.deepEqual(after.meta.manifest.stages[i], before.meta.manifest.stages[i]);
    assert.equal(after.meta.manifest.stages[4].readonly, false);
    assert.equal(after.meta.transport.schedule[4].readonly, false);
    assert.equal(after.meta.qaDiagnostic.cases.length, 4);
    assert.ok(after.meta.qaDiagnostic.flags.includes('canRejectRay=false'));
    const body = builder.functionRange(after.meta.manifest.stages[4].code, 'specularMain').text;
    assert.ok(body.includes('field >= bounds.x && field <= bounds.y'));
    assert.ok(body.includes('select(0.0, 1.0, contained)'));
    assert.ok(body.includes('globalReliefField(position)'));
  });
for (const [name, directory, expected, escaped] of [
  ['Vulkan', '.air-agents/world-support-gpu-final-vulkan-217-20261106', '8bb6f9d48bfafff7d5ea40ab983eff73f175f6b982bc9bcea52bd2fe6e07ecc0', 0],
  ['DX12', '.air-agents/world-support-gpu-final-dx12-217-20261106', '8bb6f9d48bfafff7d5ea40ab983eff73f175f6b982bc9bcea52bd2fe6e07ecc0', 0],
  ['wrong-bound control', '.air-agents/world-support-gpu-negative-final-vulkan-217-20261106', 'e18279de2bbf9f1c71d83fdf030074c27f2007b2829865ff31d35dd301eafd17', 110123],
]) {
  test(`retained ${name} readbacks validate the selected GPU observation`, { skip: !existsSync(directory) }, () => {
    const files = readdirSync(directory).filter(f => f.endsWith('.rgba16float')).sort();
    assert.equal(files.length, 2);
    for (const file of files) {
      const out = analyzeWorldSupportGpu(readFileSync(`${directory}/${file}`), 788, 559);
      assert.equal(out.sha256, expected); assert.equal(out.escaped, escaped);
      assert.ok(out.cases.every(c => c.samples === 110123));
      assert.deepEqual(out.cases.map(c => c.escaped), [escaped, 0, 0, 0]);
      assert.equal(out.coverageComplete, true);
      assert.equal(out.selectionContained, escaped === 0);
    }
  });
}
