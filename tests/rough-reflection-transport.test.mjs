import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildSpecularCompactFixture } from '../tools/specular-compact-fixture.mjs';
import { compareRoughReflectionTransport } from '../tools/rough-reflection-transport-oracle.mjs';

test('default compact numeric fixture remains byte-identical', async () => {
  const fixture = await buildSpecularCompactFixture();
  assert.equal(createHash('sha256').update(JSON.stringify(fixture)).digest('hex'),
    '55d3b73492c44c3cd5a714d2cbed37e1be3e886fe75d5d4b829e27401f3e463c');
});

test('rough-rate numeric fixture executes actual five stage entries, final shade/mix and dry identity attenuation', async () => {
  const f = await buildSpecularCompactFixture({ roughReflectionRate: true });
  assert.deepEqual(f.strides, [384, 384]);
  assert.deepEqual(f.tileSize, [8, 8]);
  assert.equal(f.width, 17); assert.equal(f.height, 13);
  assert.equal(f.shaders.length, 2);
  assert.equal(f.shaders[0][0], f.shaders[1][0]);
  for (const shaders of f.shaders) {
    assert.equal(shaders.length, 5);
    for (const source of shaders) {
      assert.match(source, /fn specularMain\(/);
      assert.doesNotMatch(source, /return color\*vec3f\(\.9,\.8,\.7\)/);
    }
    assert.match(shaders[4], /fixtureRecords\[u32\(pixel\.y\)\*dims\.x\+u32\(pixel\.x\)\] = specularStageRecords\[recordIndex\]/);
  }
  assert.match(f.shaders[1][4], /specularCompactMix\(roughReflectionReconstructedPixel\(recordIndex\)\)/);
  assert.notDeepEqual(f.frames[0], f.frames[1]);
  assert.throws(() => compareRoughReflectionTransport(f, [], []), /Frame count/);
  await assert.rejects(buildSpecularCompactFixture({ roughReflectionRate: true, solarVisibility: true }), /canonical five-stage/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('all ten actual-stage fixture modules pass Naga before GPU execution', {
  skip: !validator || !existsSync(validator),
}, async () => {
  const f = await buildSpecularCompactFixture({ roughReflectionRate: true });
  for (const source of f.shaders.flat()) {
    const checked = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  }
});
