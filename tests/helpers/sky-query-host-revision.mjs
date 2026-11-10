import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { restoreBeforeSecondaryOriginHost } from './secondary-origin-host-revision.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/sky-query-host-revision.json', import.meta.url), 'utf8'));
const hash = text => createHash('sha256').update(text).digest('hex');

// Restore only the reviewed host integration; historical GPU evidence stays pinned.
export function restoreBeforeSkyQueryHost(input) {
  let source = restoreBeforeSecondaryOriginHost(input);
  const digest = hash(source);
  const file = fixture.files.find(file => file.afterHash === digest);
  if (!file) {
    if (fixture.files.some(file => file.beforeHash === digest)) return source;
    assert.ok(!/primarySkyQueries|primarySkyQueryExport|const directTransports = new Map/.test(source),
      'Unreviewed primary sky host revision');
    return source;
  }
  for (const hunk of file.hunks) {
    assert.equal(source.split(hunk.after).length, 2, `Ambiguous sky host seam: ${file.path}`);
    source = source.replace(hunk.after, hunk.before);
  }
  assert.equal(hash(source), file.beforeHash, `Historical sky host hash: ${file.path}`);
  return source;
}
