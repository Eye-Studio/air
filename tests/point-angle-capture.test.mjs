import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { pointAngleSource, pointAngleCapture } from '../tools/point-angle-capture.mjs';
import { pointAngleMathWGSL } from '../shaders/webgpu/point-angle-math.mjs';
const path = process.env.AIR_POINT_ANGLE_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const actual = (name, body) => test(name, { skip: !existsSync(path) && 'Original217 capture absent' }, body);
const decode = b => { const n = b.readUInt32LE(8); return { meta: JSON.parse(b.subarray(16, 16 + n)), payload: b.subarray(16 + n) }; };
test('point angle source pins reject unknown data before range lookup', () => {
  for (const source of [null, '', 'fn pointHeightCoordinate() {}']) {
    assert.throws(() => pointAngleSource(source, () => assert.fail('pin must reject first')), /Audited point angle source/);
  }
});
actual('three admitted stages change only the two point-coordinate angles and append one shared helper', async () => {
  const input = readFileSync(path), { builder } = await loadRayTransport('specular'), range = builder.functionRange;
  for (const { code } of decode(input).meta.manifest.stages.slice(1, 4)) {
    const out = pointAngleSource(code, range), original = range(code, 'pointHeightCoordinate'), changed = range(out, 'pointHeightCoordinate');
    assert.ok(out.endsWith(pointAngleMathWGSL));
    assert.equal(out.slice(0, changed.start) + original.text + out.slice(changed.end).slice(0, -pointAngleMathWGSL.length), code);
    assert.equal((changed.text.match(/pointBoundedAtan2\(/g) || []).length, 2);
    assert.equal(changed.text.replaceAll('pointBoundedAtan2(', 'atan2('), original.text);
    assert.throws(() => pointAngleSource(out, range), /Audited point angle source/);
  }
});
actual('full input, payload, schedule and metadata remain unchanged except three module sources', async () => {
  const input = readFileSync(path), before = decode(input), { builder } = await loadRayTransport('specular');
  const after = decode(pointAngleCapture(input, builder.functionRange));
  assert.deepEqual(after.payload, before.payload);
  for (const [i, stage] of after.meta.manifest.stages.entries()) {
    if (i === 0 || i === 4) assert.equal(stage.code, before.meta.manifest.stages[i].code);
    else assert.equal(stage.code, pointAngleSource(before.meta.manifest.stages[i].code, builder.functionRange));
    stage.code = before.meta.manifest.stages[i].code;
  }
  assert.deepEqual(after.meta, before.meta);
});
