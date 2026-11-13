import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { buildParentLocalGridCache, planParentLocalGridCache } from '../engine/world/parent-local-grid-cache.mjs';

assert.equal(process.argv.length, 3, 'Supply the pinned global-relief.bin');
const bytes = readFileSync(process.argv[2]);
const fieldSha256 = createHash('sha256').update(bytes).digest('hex');
assert.equal(bytes.length, 12886552);
assert.equal(fieldSha256, '77496b4408c059158c80ce6f82631562203888cc6d8d82dfc859688df1a1f945');
const field = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const budget = 96 * 1024 * 1024;
const plans = [planParentLocalGridCache({ width: field[2], height: field[3], maxBytes: budget }),
  planParentLocalGridCache({ width: 602, height: 602, maxBytes: budget })];
assert.ok(plans.reduce((sum, plan) => sum + plan.peakBytes, 0) <= budget);
for (const [i, plan] of plans.entries()) {
  const offset = i ? field[9] : 16;
  const data = field.subarray(offset, offset + plan.width * plan.height);
  const start = performance.now();
  const cache = buildParentLocalGridCache({ data, width: plan.width, height: plan.height, maxBytes: budget });
  for (let sample = 0; sample < 64; sample++) {
    const x = (sample * 7919) % plan.recordsWidth, y = (sample * 104729) % plan.recordsHeight;
    const dx = [], dy = [], heights = [];
    for (let v = 0; v < 4; v++) for (let u = 0; u < 4; u++) {
      const at = (y + v) * plan.width + x + u;
      heights.push(data[at]);
      if (u < 3) dx.push(Math.fround(data[at + 1] - data[at]));
      if (v < 3) dy.push(Math.fround(data[at + plan.width] - data[at]));
    }
    const direct = new Float32Array([Math.min(...dx), Math.max(...dx), Math.min(...dy), Math.max(...dy),
      Math.min(...heights), Math.max(...heights), 1, 0]);
    const cached = new Float32Array(cache.read(x, y));
    assert.ok(Buffer.from(direct.buffer).equals(Buffer.from(cached.buffer)), 'Actual packet scan mismatch');
  }
  console.log(JSON.stringify({ grid: i ? 'fine' : 'coarse', atlasBytes: plan.atlasBytes,
    peakBytes: plan.peakBytes, buildAndChecksMs: performance.now() - start,
    actualRecordsChecked: 64, fieldSha256, gpuExecuted: false, runtimeAdmitted: false }));
}
