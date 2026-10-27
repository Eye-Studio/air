import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { openVerifiedCogSource } from '../tools/verified-cog-source.mjs';

const url = 'https://example.org/immutable.tif';
const data = Uint8Array.from({ length: 128 }, (_, i) => i);
const etag = '"generation-one"';
function server({ full = false, truncated = false, changed = false } = {}) {
  const calls = [];
  return { calls, fetch: async (_url, options) => {
    calls.push(options);
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': '128', etag } });
    const [, low, high] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range);
    assert.equal(options.headers['If-Match'], etag);
    return new Response(data.slice(+low, +high + (truncated ? 0 : 1)), { status: full ? 200 : 206,
      headers: { 'content-range': `bytes ${low}-${high}/128`, etag: changed ? '"other"' : etag } });
  } };
}
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'air-cog-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('air-cog-'));
    return rm(directory, { recursive: true, force: true });
  });
  return directory;
}
test('exact ranges persist with SHA and reopen without transferring them again', async t => {
  const directory = await fixture(t), host = server();
  const first = await openVerifiedCogSource({ url, directory, fetch: host.fetch });
  assert.deepEqual(new Uint8Array((await first.fetch([{ offset: 16, length: 32 }]))[0]), data.slice(16, 48));
  assert.equal(first.stats().transferred, 32); await first.close();
  const second = await openVerifiedCogSource({ url, directory, fetch: host.fetch });
  await second.fetch([{ offset: 16, length: 32 }]);
  assert.equal(second.stats().requests, 0); assert.equal(second.stats().cachedBytes, 32);
  await second.close(); assert.equal(host.calls.length, 3);
});
test('rejects full-file, mutable identity, truncation and corrupt permanent ranges', async t => {
  for (const options of [{ full: true }, { changed: true }, { truncated: true }]) {
    const directory = await fixture(t), host = server(options);
    const source = await openVerifiedCogSource({ url, directory, fetch: host.fetch });
    await assert.rejects(source.fetch([{ offset: 0, length: 16 }]), /range|truncated/);
    await source.close();
  }
  const directory = await fixture(t), host = server();
  const source = await openVerifiedCogSource({ url, directory, fetch: host.fetch });
  await source.fetch([{ offset: 0, length: 16 }]);
  await writeFile(join(directory, '0-16.bin'), new Uint8Array(16));
  await assert.rejects(source.fetch([{ offset: 0, length: 16 }]), /integrity/); await source.close();
});
test('serial transfer budgets, closed lifetime and invalid slices are enforced', async t => {
  const directory = await fixture(t), host = server();
  const source = await openVerifiedCogSource({ url, directory, fetch: host.fetch, maxBytes: 20, maxRequests: 1 });
  const first = source.fetch([{ offset: 0, length: 16 }]);
  const second = source.fetch([{ offset: 16, length: 16 }]);
  await first; await assert.rejects(second, /budget/);
  for (const slice of [{ offset: -1, length: 1 }, { offset: 120, length: 16 }, { offset: 0, length: Infinity }])
    await assert.rejects(source.fetch([slice]), /range/);
  await source.close(); await assert.rejects(source.fetch([{ offset: 0, length: 16 }]), /closed/);
  assert.equal(host.calls.length, 2);
});
