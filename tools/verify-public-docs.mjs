import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { renderPublicDocs } from './build-public-docs.mjs';

const [origin, revision] = process.argv.slice(2);
assert.match(revision ?? '', /^[a-f0-9]{40}$/);
const base = new URL(origin);
assert.equal(base.protocol, 'https:');
assert.ok(!base.username && !base.password);
const root = fileURLToPath(new URL('..', import.meta.url));
const markdown = (await readFile(new URL('../website/docs/mechanisms.md', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const expected = await renderPublicDocs(markdown, { root, revision });
async function get(path) {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(20000), cache: 'no-store' });
  assert.equal(response.status, 200, path);
  return response.text();
}
const html = await get('/docs/');
assert.equal(html, expected.html, 'Public manual must match this revision exactly, not a stale SPA fallback');
assert.equal(await get('/docs/styles.css'), (await readFile(new URL('../website/docs/styles.css', import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
const manifest = JSON.parse(await get('/docs/manifest.json'));
assert.equal(manifest.revision, revision);
assert.equal(manifest.contentSha256, createHash('sha256').update(markdown).digest('hex'));
assert.deepEqual(manifest.sections, expected.sections);
assert.deepEqual(manifest.sources, expected.sources);
console.log(JSON.stringify({ passed: true, revision, sections: expected.sections.length, sources: expected.sources.length }));
