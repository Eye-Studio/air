import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { restorePrePointProfileFixture } from './helpers/point-profile-source-revision.mjs';
test('only the reviewed optional point IO delta reconstructs the historical primary fixture', async () => {
  const source = await readFile(new URL('../tools/helpers/indirect-primary-frame-fixture.mjs', import.meta.url));
  const restored = restorePrePointProfileFixture(source);
  assert.equal(createHash('sha256').update(restored).digest('hex'), '873d3f2a2a7f638765882f96783f9d297ccbababf37d116f292b6651aef14590');
  assert.equal(restorePrePointProfileFixture(restored), restored);
  assert.throws(() => restorePrePointProfileFixture(source + '\n// unreviewed change\n'), /Unreviewed/);
});
