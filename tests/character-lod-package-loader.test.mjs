import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  OPTIONAL_LOD_LEVELS,
  STREAM_KEYS,
  buildLodPackageSidecar,
  buildSourceRigIdentity,
  fullOnlyReadiness,
  selectCharacterLod,
} from '../engine/character/lod-policy.mjs';
import {
  DEFAULT_MAX_SIDECAR_BYTES,
  MAX_OPTIONAL_LOD_LEVELS,
  decodeLodPackageSidecar,
  hashStreamBytes,
  loadOptionalLodPackage,
  sha256Hex,
  verifyLodLevelStreams,
} from '../engine/character/lod-package-loader.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const bakedManifest = JSON.parse(
  readFileSync(join(root, 'assets/character/baked-v5/manifest.json'), 'utf8'),
);
const rig = buildSourceRigIdentity(bakedManifest);

function bytesOf(text) {
  return new TextEncoder().encode(text);
}

async function fixtureLevel(label, seed) {
  const streams = {};
  const meta = {};
  for (const key of STREAM_KEYS) {
    const payload = bytesOf(`${label}:${key}:${seed}`);
    streams[key] = payload;
    meta[key] = await hashStreamBytes(payload);
  }
  return { streams, meta };
}

async function buildFixturePackage() {
  const medium = await fixtureLevel('medium', 'ok');
  const distant = await fixtureLevel('distant', 'ok');
  const sourceStreams = {};
  for (const key of STREAM_KEYS) {
    sourceStreams[key] = await hashStreamBytes(bytesOf(`source:${key}`));
  }
  const sidecar = buildLodPackageSidecar({
    rig,
    sourceStreams,
    levels: {
      medium: {
        requestedTriangles: 24,
        achievedTriangles: 24,
        vertexCount: 12,
        streams: medium.meta,
      },
      distant: {
        requestedTriangles: 8,
        achievedTriangles: 8,
        vertexCount: 6,
        streams: distant.meta,
      },
    },
  });
  const files = new Map();
  files.set('/pkg/lod-package.json', bytesOf(JSON.stringify(sidecar)));
  for (const key of STREAM_KEYS) {
    files.set(`/pkg/medium/${key}.bin`, medium.streams[key]);
    files.set(`/pkg/distant/${key}.bin`, distant.streams[key]);
  }
  return { sidecar, files, medium, distant };
}

function makeFetch(files, { abortAfter = null, mutate = null } = {}) {
  let calls = 0;
  const fetchImpl = async (url, opts = {}) => {
    checkAbort(opts.signal);
    calls += 1;
    if (abortAfter != null && calls > abortAfter) {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    }
    const path = new URL(url, 'https://fixture.local').pathname;
    let body = files.get(path);
    if (!body) {
      return {
        ok: false,
        status: 404,
        headers: { get: () => null },
        body: { cancel: async () => {}, getReader: null },
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    }
    if (mutate) body = mutate(path, body) ?? body;
    const bytes = body;
    return {
      ok: true,
      status: 200,
      headers: {
        get(name) {
          return name.toLowerCase() === 'content-length' ? String(bytes.byteLength) : null;
        },
      },
      body: {
        cancel: async () => {},
        getReader() {
          let done = false;
          return {
            async read() {
              checkAbort(opts.signal);
              if (done) return { done: true, value: undefined };
              done = true;
              return { done: false, value: bytes };
            },
            async cancel() {},
            releaseLock() {},
          };
        },
      },
      async arrayBuffer() {
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      },
    };
  };
  fetchImpl.calls = () => calls;
  return fetchImpl;
}

function checkAbort(signal) {
  if (signal?.aborted) {
    const err = signal.reason instanceof Error ? signal.reason : new Error('aborted');
    err.name = 'AbortError';
    throw err;
  }
}

test('loader bounds optional levels to two and keeps policy selection compatible', () => {
  assert.equal(MAX_OPTIONAL_LOD_LEVELS, 2);
  assert.deepEqual([...OPTIONAL_LOD_LEVELS], ['medium', 'distant']);
  assert.ok(DEFAULT_MAX_SIDECAR_BYTES > 0);
  const readiness = fullOnlyReadiness();
  assert.deepEqual(readiness, { full: true, medium: false, distant: false });
  const picked = selectCharacterLod({
    projectedPixelSize: 50,
    readiness,
  });
  assert.equal(picked.level, 'full');
  assert.equal(picked.fallback, true);
});

test('decode accepts byte-valid sidecar and rejects rig/hash mismatches', async () => {
  const { sidecar, medium } = await buildFixturePackage();
  const ok = decodeLodPackageSidecar(JSON.stringify(sidecar));
  assert.equal(ok.ok, true);
  assert.equal(ok.sidecar.source.boneCount, 52);

  const badBones = {
    ...sidecar,
    source: { ...sidecar.source, boneCount: 51 },
  };
  assert.equal(decodeLodPackageSidecar(badBones).ok, false);

  const expectMismatch = decodeLodPackageSidecar(sidecar, {
    expectStreams: {
      medium: {
        ...medium.meta,
        indices: { ...medium.meta.indices, sha256: '0'.repeat(64) },
      },
    },
  });
  assert.equal(expectMismatch.ok, false);
  assert.ok(expectMismatch.issues.includes('medium-hash-mismatch'));
});

test('verifyLodLevelStreams checks expected sizes and hashes', async () => {
  const { medium } = await buildFixturePackage();
  const good = await verifyLodLevelStreams(medium.streams, medium.meta);
  assert.equal(good.ok, true);

  const wrongSize = {
    ...medium.streams,
    indices: bytesOf('wrong-size'),
  };
  const badSize = await verifyLodLevelStreams(wrongSize, medium.meta);
  assert.equal(badSize.ok, false);
  assert.ok(badSize.issues.some((i) => i.includes('size-mismatch')));

  const tampered = new Uint8Array(medium.streams.indices);
  tampered[0] ^= 0xff;
  const badHash = await verifyLodLevelStreams(
    { ...medium.streams, indices: tampered },
    medium.meta,
  );
  assert.equal(badHash.ok, false);
  assert.ok(badHash.issues.some((i) => i.includes('hash-mismatch')));
});

test('loadOptionalLodPackage loads bounded levels from fixtures', async () => {
  const { files, sidecar } = await buildFixturePackage();
  const fetchImpl = makeFetch(files);
  const loaded = await loadOptionalLodPackage({
    baseUrl: 'https://fixture.local/pkg/',
    fetch: fetchImpl,
    crypto: globalThis.crypto,
  });
  assert.equal(loaded.ok, true);
  assert.equal(loaded.readiness.full, true);
  assert.equal(loaded.readiness.medium, true);
  assert.equal(loaded.readiness.distant, true);
  assert.equal(loaded.sidecar.schema, sidecar.schema);
  assert.equal(loaded.levels.medium.streams.position.byteLength, files.get('/pkg/medium/position.bin').byteLength);
  const pick = loaded.select(50);
  assert.equal(pick.level, 'distant');
  assert.equal(pick.fallback, false);
  assert.equal('qaRoot' in loaded, false);
});

test('missing or mismatched package keeps full-only readiness', async () => {
  const missing = await loadOptionalLodPackage({
    baseUrl: 'https://fixture.local/missing/',
    fetch: makeFetch(new Map()),
    crypto: globalThis.crypto,
  });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.readiness, fullOnlyReadiness());
  assert.equal(selectCharacterLod({
    projectedPixelSize: 50,
    readiness: missing.readiness,
  }).level, 'full');

  const { files } = await buildFixturePackage();
  const tamperedFetch = makeFetch(files, {
    mutate(path, body) {
      if (path.endsWith('/medium/indices.bin')) {
        const out = new Uint8Array(body);
        out[0] ^= 0xff;
        return out;
      }
      return body;
    },
  });
  const mismatched = await loadOptionalLodPackage({
    baseUrl: 'https://fixture.local/pkg/',
    fetch: tamperedFetch,
    crypto: globalThis.crypto,
  });
  assert.equal(mismatched.ok, true);
  assert.equal(mismatched.readiness.medium, false);
  assert.equal(mismatched.readiness.distant, true);
  assert.equal(mismatched.readiness.full, true);
  assert.equal(mismatched.select(50).level, 'distant');
  assert.equal(mismatched.select(200).level, 'full');
});

test('loader is abortable during fetch/decode', async () => {
  const { files } = await buildFixturePackage();
  const controller = new AbortController();
  controller.abort(Object.assign(new Error('preabort'), { name: 'AbortError' }));
  await assert.rejects(
    () => loadOptionalLodPackage({
      baseUrl: 'https://fixture.local/pkg/',
      fetch: makeFetch(files),
      crypto: globalThis.crypto,
      signal: controller.signal,
    }),
    (err) => err?.name === 'AbortError',
  );

  // Abort after sidecar response is returned, before stream reads continue.
  const mid = new AbortController();
  const baseFetch = makeFetch(files);
  let calls = 0;
  const fetchImpl = async (url, opts = {}) => {
    checkAbort(opts.signal);
    calls += 1;
    const response = await baseFetch(url, opts);
    if (calls === 1) mid.abort(Object.assign(new Error('midabort'), { name: 'AbortError' }));
    checkAbort(opts.signal);
    return response;
  };
  await assert.rejects(
    () => loadOptionalLodPackage({
      baseUrl: 'https://fixture.local/pkg/',
      fetch: fetchImpl,
      crypto: globalThis.crypto,
      signal: mid.signal,
    }),
    (err) => err?.name === 'AbortError',
  );
});

test('portable sha256 matches fixture bytes and rejects oversized sidecar budget', async () => {
  const payload = bytesOf('budget-check');
  const hex = await sha256Hex(payload);
  assert.equal(hex.length, 64);
  assert.equal((await hashStreamBytes(payload)).sha256, hex);

  const { files } = await buildFixturePackage();
  const huge = await loadOptionalLodPackage({
    baseUrl: 'https://fixture.local/pkg/',
    fetch: makeFetch(files),
    crypto: globalThis.crypto,
    maxSidecarBytes: 16,
  });
  assert.equal(huge.ok, false);
  assert.deepEqual(huge.readiness, fullOnlyReadiness());
});

test('no Node imports or hardcoded QA paths in loader/policy modules', async () => {
  const policySrc = readFileSync(join(root, 'engine/character/lod-policy.mjs'), 'utf8');
  const loaderSrc = readFileSync(join(root, 'engine/character/lod-package-loader.mjs'), 'utf8');
  for (const src of [policySrc, loaderSrc]) {
    assert.equal(/from ['"]node:/.test(src), false);
    assert.equal(/D:\/AirLod/.test(src), false);
    assert.equal(/PROVEN_QA_ROOT/.test(src), false);
  }
  // Dynamic import stays browser-safe (Web Crypto present in Node test runner).
  const mod = await import('../engine/character/lod-package-loader.mjs');
  assert.equal(typeof mod.loadOptionalLodPackage, 'function');
});
