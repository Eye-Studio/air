import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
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

test('metadata rejection retains HTTP status without classifying network failures as missing coverage', async t => {
  const directory = await fixture(t);
  for (const status of [403, 404, 429, 500]) {
    await assert.rejects(openVerifiedCogSource({ url, directory,
      fetch: async () => new Response(null, { status }) }), error => error.status === status);
  }
  const failure = Error('network unreachable');
  await assert.rejects(openVerifiedCogSource({ url, directory,
    fetch: async () => { throw failure; } }), error => error === failure && error.status === undefined);
});

test('opt-in block reads coalesce tiny TIFF metadata, preserve exact bytes and resume from disk', async t => {
  const directory = await fixture(t), block = 4096, size = block * 3 + 17;
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i ^ (i >>> 8)) & 255), ranges = [];
  const fetch = async (_url, options) => {
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(size), etag } });
    const [, low, high] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);
    ranges.push([low, high]); assert.equal(options.headers['If-Match'], etag);
    return new Response(bytes.slice(low, high + 1), { status: 206,
      headers: { etag, 'content-range': `bytes ${low}-${high}/${size}` } });
  };
  const source = await openVerifiedCogSource({ url, directory, fetch, readBlockBytes: block });
  const slices = [{ offset: 14, length: 4 }, { offset: 100, length: 4 },
    { offset: block - 3, length: 11 }, { offset: size - 7, length: 7 }];
  const values = await source.fetch(slices);
  slices.forEach((slice, i) => assert.deepEqual(new Uint8Array(values[i]), bytes.slice(slice.offset, slice.offset + slice.length)));
  assert.deepEqual(ranges, [[0, block - 1], [block, block * 2 - 1], [block * 3, size - 1]]);
  assert.equal(source.stats().transferred, block * 2 + 17);
  await source.close();
  const reopened = await openVerifiedCogSource({ url, directory, fetch, readBlockBytes: block });
  await reopened.fetch(slices); assert.equal(reopened.stats().requests, 0); await reopened.close();
  await writeFile(join(directory, `0-${block}.bin`), new Uint8Array(block));
  const corrupt = await openVerifiedCogSource({ url, directory, fetch, readBlockBytes: block });
  await assert.rejects(corrupt.fetch([{ offset: 18, length: 4 }]), /integrity/);
  await corrupt.close(); assert.equal(ranges.length, 3);
});

test('block read admission charges actual transferred bytes/requests and validates options before IO', async t => {
  const directory = await fixture(t);
  for (const readBlockBytes of [-1, 1, 5000, 524288, Infinity, '4096']) {
    await assert.rejects(openVerifiedCogSource({ url, directory, readBlockBytes,
      fetch: () => { throw Error('invalid block must fail before IO'); } }), /block budget/);
  }
  const host = server();
  const source = await openVerifiedCogSource({ url, directory, fetch: host.fetch,
    readBlockBytes: 4096, maxBytes: 16 });
  await assert.rejects(source.fetch([{ offset: 1, length: 4 }]), /budget/);
  assert.equal(host.calls.length, 1, 'HEAD only; widened range cannot evade byte admission');
  await source.close();
});

test('a failed transfer stops already queued TIFF reads instead of draining more network work', async t => {
  const directory = await fixture(t);
  let requests = 0;
  const source = await openVerifiedCogSource({ url, directory, fetch: async (_url, options) => {
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': '128', etag } });
    requests++; throw Error('range body unavailable');
  } });
  const jobs = [0, 16, 32].map(offset => source.fetch([{ offset, length: 16 }]));
  const results = await Promise.allSettled(jobs);
  assert.ok(results.every(result => result.status === 'rejected' && /body unavailable/.test(result.reason.message)));
  assert.equal(requests, 1);
  await source.close();
  await assert.rejects(source.fetch([{ offset: 0, length: 16 }]), /closed/);
  assert.equal(requests, 1);
});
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

test('large compressed blocks split into bounded immutable HTTP ranges', async t => {
  const directory = await fixture(t), size = 5 * 1024 * 1024 + 13, calls = [];
  const fetch = async (_url, options) => {
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(size), etag } });
    const [, low, high] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);
    const length = high - low + 1;
    assert.ok(length <= 256 * 1024); calls.push(length);
    return new Response(new Uint8Array(length).fill(7), { status: 206,
      headers: { etag, 'content-range': `bytes ${low}-${high}/${size}` } });
  };
  const source = await openVerifiedCogSource({ url, directory, fetch, maxBytes: size });
  const [result] = await source.fetch([{ offset: 0, length: size }]);
  assert.equal(result.byteLength, size); assert.ok(new Uint8Array(result).every(value => value === 7));
  assert.equal(calls.length, 21); assert.equal(source.stats().transferred, size);
  await source.close();
});

test('verified legacy large ranges remain usable without redownloading or rewriting', async t => {
  const directory = await fixture(t), size = 4 * 1024 * 1024, file = `0-${size}.bin`;
  const bytes = new Uint8Array(size).fill(19);
  const manifest = { version: 1, url, etag, sourceBytes: size, ranges: {
    [`0:${size}`]: { file, bytes: size, sha256: createHash('sha256').update(bytes).digest('hex') },
  } };
  await writeFile(join(directory, file), bytes);
  const original = JSON.stringify(manifest);
  await writeFile(join(directory, 'manifest.json'), original);
  const fetch = async (_url, options) => {
    assert.equal(options.method, 'HEAD', 'legacy range must not be requested');
    return new Response(null, { headers: { 'content-length': String(size), etag } });
  };
  const source = await openVerifiedCogSource({ url, directory, fetch });
  assert.deepEqual(new Uint8Array((await source.fetch([{ offset: 0, length: size }]))[0]), bytes);
  assert.equal(source.stats().requests, 0);
  assert.equal(source.stats().cachedBytes, size);
  await source.close();
  assert.equal(await readFile(join(directory, 'manifest.json'), 'utf8'), original);
});

test('completed small pieces survive a later failed transfer and resume with the same identity', async t => {
  const directory = await fixture(t), piece = 256 * 1024, size = piece * 2 + 17;
  const calls = [];
  let fail = true;
  const fetch = async (_url, options) => {
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(size), etag } });
    const [, low, high] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);
    calls.push(low);
    if (low === piece && fail) throw Error('transfer interrupted');
    return new Response(new Uint8Array(high - low + 1).fill(23), { status: 206,
      headers: { etag, 'content-range': `bytes ${low}-${high}/${size}` } });
  };
  const first = await openVerifiedCogSource({ url, directory, fetch });
  await assert.rejects(first.fetch([{ offset: 0, length: size }]), /interrupted/);
  await first.close(); fail = false;
  const second = await openVerifiedCogSource({ url, directory, fetch });
  const [result] = await second.fetch([{ offset: 0, length: size }]);
  assert.ok(new Uint8Array(result).every(value => value === 23));
  assert.equal(second.stats().cachedBytes, piece);
  assert.deepEqual(calls, [0, piece, piece, piece * 2]);
  await second.close();
});

test('mixed legacy and new ranges reconstruct nonconstant bytes in exact order', async t => {
  const directory = await fixture(t), legacy = 4 * 1024 * 1024, size = legacy + 300003;
  const bytes = Uint8Array.from({ length: size }, (_, i) => (i ^ (i >>> 18) ^ (i >>> 8)) & 255);
  const file = `0-${legacy}.bin`, old = bytes.subarray(0, legacy), calls = [];
  await writeFile(join(directory, file), old);
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ version: 1, url, etag,
    sourceBytes: size, ranges: { [`0:${legacy}`]: { file, bytes: legacy,
      sha256: createHash('sha256').update(old).digest('hex') } } }));
  const fetch = async (_url, options) => {
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(size), etag } });
    const [, low, high] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);
    calls.push([low, high]);
    return new Response(bytes.slice(low, high + 1), { status: 206,
      headers: { etag, 'content-range': `bytes ${low}-${high}/${size}` } });
  };
  const source = await openVerifiedCogSource({ url, directory, fetch });
  assert.deepEqual(new Uint8Array((await source.fetch([{ offset: 0, length: size }]))[0]), bytes);
  assert.deepEqual(calls, [[legacy, legacy + 262143], [legacy + 262144, size - 1]]);
  assert.equal(source.stats().cachedBytes, legacy);
  await source.close();
});

test('split transfers stop on cancellation and on the original aggregate budgets', async t => {
  for (const mode of ['abort', 'bytes', 'requests']) {
    const directory = await fixture(t), controller = new AbortController();
    const piece = 256 * 1024, size = piece * 2 + 1;
    let calls = 0;
    const fetch = async (_url, options) => {
      if (options.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(size), etag } });
      calls++;
      if (mode === 'abort' && calls === 2) controller.abort(Error('view changed'));
      options.signal.throwIfAborted();
      const [, low, high] = /bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);
      return new Response(new Uint8Array(high - low + 1), { status: 206,
        headers: { etag, 'content-range': `bytes ${low}-${high}/${size}` } });
    };
    const source = await openVerifiedCogSource({ url, directory, fetch,
      maxBytes: mode === 'bytes' ? piece : size, maxRequests: mode === 'requests' ? 1 : 128 });
    await assert.rejects(source.fetch([{ offset: 0, length: size }], controller.signal),
      mode === 'abort' ? /view changed/ : /budget/);
    assert.equal(calls, mode === 'abort' ? 2 : 1);
    assert.equal(source.stats().transferred, piece);
    await source.close();
  }
});
