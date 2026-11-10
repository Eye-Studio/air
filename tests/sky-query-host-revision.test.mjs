import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { restoreBeforeSkyQueryHost } from './helpers/sky-query-host-revision.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/sky-query-host-revision.json', import.meta.url), 'utf8'));
const hash = text => createHash('sha256').update(text).digest('hex');
for (const file of fixture.files) {
  test(`exact pre-integration restoration: ${file.path}`, () => {
    const source = readFileSync(new URL(`../${file.path}`, import.meta.url), 'utf8');
    const restored = restoreBeforeSkyQueryHost(source);
    assert.equal(hash(restored), file.beforeHash);
    assert.equal(restoreBeforeSkyQueryHost(restored), restored);
    assert.throws(() => restoreBeforeSkyQueryHost(`${source}\n// drift\n`), /Unreviewed/);
  });
}
test('unrelated historical sources remain unchanged', () => {
  assert.equal(restoreBeforeSkyQueryHost('export const untouched = true;\n'), 'export const untouched = true;\n');
});
