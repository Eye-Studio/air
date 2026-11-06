import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { verifyReliefRootContextReadback as verify } from '../tools/verify-relief-root-context-readback.mjs';

const base = new URL('../docs/evidence/relief-root-context-20261106/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', base)));
const buffers = Object.fromEntries(report.artifacts.map(a => [a.name,
  gunzipSync(readFileSync(new URL(a.name + '.gz', base)), { maxOutputLength: 2 * 1024 * 1024 })]));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function mutate(changes) {
  const r = structuredClone(report), b = { ...buffers };
  for (const [name, at, bits] of changes) {
    b[name] = Buffer.from(b[name]); b[name].writeUInt32LE(bits >>> 0, at);
    r.artifacts.find(a => a.name === name).sha256 = sha(b[name]);
  }
  return [r, b];
}

test('actual seven readbacks retain all roots/positive hits, controls, query bytes and full sky', () => {
  const r = verify(report, buffers);
  assert.deepEqual({ artifacts: r.artifacts, queries: r.queries, positiveRoots: r.positiveRoots },
    { artifacts: 7, queries: 11463, positiveRoots: 5719 });
  for (const key of ['sourceAccepted', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(r[key], false);
});

test('metadata cannot waive success, nonacceptance or pinned fixture identities', () => {
  for (const change of [{ ok: false }, { errors: null }, { errors: ['device lost'] },
    { rootLocalContext: false }, { performanceAccepted: true }, { performanceAccepted: undefined },
    { fullSceneAccepted: true }, { sourceAccepted: true }, { fieldBytes: 0 }, { fieldSha256: '' },
    { queries: 0 }, { positiveRoots: 0 }, { rootSha256: '' }, { colorSha256: '' }]) {
    assert.throws(() => verify({ ...report, ...change }, buffers));
  }
});

test('artifact set, extents, buffer types and hashes are mandatory', () => {
  assert.throws(() => verify({ ...report, artifacts: report.artifacts.slice(1) }, buffers));
  const duplicate = structuredClone(report); duplicate.artifacts[0] = duplicate.artifacts[1];
  assert.throws(() => verify(duplicate, buffers));
  assert.throws(() => verify(report, { ...buffers, extra: Buffer.alloc(4) }));
  for (const a of report.artifacts) {
    assert.throws(() => verify(report, { ...buffers, [a.name]: undefined }));
    assert.throws(() => verify(report, { ...buffers, [a.name]: new Uint8Array(a.bytes) }));
    const r = structuredClone(report), b = { ...buffers, [a.name]: buffers[a.name].subarray(0, a.bytes - 4) };
    Object.assign(r.artifacts.find(x => x.name === a.name), { bytes: a.bytes - 4, sha256: sha(b[a.name]) });
    assert.throws(() => verify(r, b), /Artifact extent/);
    const badHash = structuredClone(report); badHash.artifacts.find(x => x.name === a.name).sha256 = '';
    assert.throws(() => verify(badHash, buffers), /Artifact hash/);
  }
});

test('rehashed query mutations cannot change origin, direction, padding or the tail', () => {
  for (const at of [0, 12, 16, 28, 366812]) {
    assert.throws(() => verify(...mutate([['queries.bin', at, buffers['queries.bin'].readUInt32LE(at) ^ 1]])), /Pinned queries/);
  }
});

test('individual and coordinated root mutations cannot fake canonical identity', () => {
  for (const name of ['root.bin', 'contextRoot.bin']) {
    assert.throws(() => verify(...mutate([[name, 45848, 0]])), /Root identity/);
  }
  for (const bits of [0, 0x7f800000, 0x7fc0a111, 0xbf800000]) {
    assert.throws(() => verify(...mutate(['root.bin', 'contextRoot.bin'].map(name => [name, 0, bits]))), /Pinned roots/);
  }
});

test('changed directions require exact -1 and omissions preserve every poison bit', () => {
  for (const at of [0, 45848]) for (const bits of [0, 0xff800000, 0xc0000000, 0x7fc00000]) {
    assert.throws(() => verify(...mutate([['contextRoot-changed.bin', at, bits]])), /exact -1/);
    assert.throws(() => verify(...mutate([['contextRoot-omitted.bin', at, bits]])), /Omission poison/);
  }
});

test('full-sky equality and pins include alpha and inactive/tail words', () => {
  for (const at of [0, 12, 1048572]) {
    const bits = (buffers['reference.bin'].readUInt32LE(at) ^ 1) >>> 0;
    assert.throws(() => verify(...mutate([['contextReference.bin', at, bits]])), /Sky identity/);
    assert.throws(() => verify(...mutate(['reference.bin', 'contextReference.bin'].map(name => [name, at, bits]))), /Pinned sky/);
  }
});
