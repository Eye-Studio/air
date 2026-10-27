import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDetailAdmission } from '../tools/world-detail-admission.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'air-detail-admission-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function options(root, overrides = {}) {
  return {
    root,
    maxStorageBytes: 1024 * 1024,
    reserveBytes: 1024,
    maxPreparations: 12,
    periodMs: 1000,
    now: () => 10_000,
    minimumFreeBytes: 1024,
    freeBytes: async () => 1024 * 1024 * 1024,
    ...overrides,
  };
}

test('concurrent claims admit exactly the configured rate and persist before resolving', async (t) => {
  const root = await fixture(t);
  const admission = createDetailAdmission(options(root));
  const results = await Promise.all(Array.from({ length: 40 }, async () => {
    const result = await admission.claim();
    if (result.allowed) {
      JSON.parse(await readFile(join(root, '.admission.json'), 'utf8'));
    }
    return result;
  }));
  assert.equal(results.filter((result) => result.allowed).length, 12);
  assert.deepEqual(results.filter((result) => !result.allowed),
    Array.from({ length: 28 }, () => ({ allowed: false, reason: 'rate' })));
  assert.deepEqual(await readdir(root), ['.admission.json']);
  assert.deepEqual(await createDetailAdmission(options(root)).claim(),
    { allowed: false, reason: 'rate' });
});

test('recreation retains all prior claims rather than resetting the rate', async (t) => {
  const root = await fixture(t);
  const config = options(root, { maxPreparations: 2 });
  assert.equal((await createDetailAdmission(config).claim()).allowed, true);
  assert.equal((await createDetailAdmission(config).claim()).allowed, true);
  const before = await readFile(join(root, '.admission.json'), 'utf8');
  assert.deepEqual(await createDetailAdmission(config).claim(), { allowed: false, reason: 'rate' });
  assert.equal(await readFile(join(root, '.admission.json'), 'utf8'), before);
});

test('a claim expires exactly at the period boundary, not one millisecond before', async (t) => {
  const root = await fixture(t);
  let time = 10_000;
  const config = options(root, { maxPreparations: 1, now: () => time });
  assert.equal((await createDetailAdmission(config).claim()).allowed, true);
  time = 10_999;
  assert.deepEqual(await createDetailAdmission(config).claim(), { allowed: false, reason: 'rate' });
  time = 11_000;
  const restarted = createDetailAdmission(config);
  assert.equal((await restarted.claim()).allowed, true);
  assert.deepEqual(await restarted.claim(), { allowed: false, reason: 'rate' });
});

test('storage includes permanent source and nested unknown files without deleting either', async (t) => {
  const root = await fixture(t);
  await mkdir(join(root, 'source'));
  await mkdir(join(root, 'unrecognized', 'nested'), { recursive: true });
  const source = join(root, 'source', 'permanent.tif');
  const unknown = join(root, 'unrecognized', 'nested', 'opaque.bin');
  await writeFile(source, Buffer.alloc(600, 0x53));
  await writeFile(unknown, Buffer.alloc(301, 0x55));
  const admission = createDetailAdmission(options(root, { maxStorageBytes: 1000, reserveBytes: 100 }));
  assert.deepEqual(await admission.claim(), { allowed: false, reason: 'storage' });
  assert.deepEqual(await readFile(source), Buffer.alloc(600, 0x53));
  assert.deepEqual(await readFile(unknown), Buffer.alloc(301, 0x55));
  assert.deepEqual((await readdir(root)).sort(), ['source', 'unrecognized']);
});

test('small storage options permit an under-budget claim', async (t) => {
  const root = await fixture(t);
  await writeFile(join(root, 'unknown.bin'), Buffer.alloc(100));
  const admission = createDetailAdmission(options(root, { maxStorageBytes: 4096, reserveBytes: 100 }));
  assert.equal((await admission.claim()).allowed, true);
  assert.equal((await readFile(join(root, 'unknown.bin'))).length, 100);
});

test('injected free-space refusal does not consume a rate slot or delete data', async (t) => {
  const root = await fixture(t);
  const file = join(root, 'permanent.dat');
  await writeFile(file, 'preserve me');
  let available = 0;
  const admission = createDetailAdmission(options(root, {
    maxPreparations: 1,
    freeBytes: async (scannedRoot) => {
      assert.equal(scannedRoot, root);
      return available;
    },
  }));
  assert.deepEqual(await admission.claim(), { allowed: false, reason: 'free-space' });
  assert.equal(await readFile(file, 'utf8'), 'preserve me');
  available = 1024 * 1024 * 1024;
  assert.equal((await admission.claim()).allowed, true);
  assert.deepEqual(await admission.claim(), { allowed: false, reason: 'rate' });
});

test('malformed JSON ledger rejects without overwriting it', async (t) => {
  const root = await fixture(t);
  const ledger = join(root, '.admission.json');
  const malformed = '{"truncated":';
  await writeFile(ledger, malformed);
  await assert.rejects(async () => createDetailAdmission(options(root)).claim());
  assert.equal(await readFile(ledger, 'utf8'), malformed);
});

test('valid JSON with an invalid ledger shape fails closed', async (t) => {
  for (const value of [null, 'not a ledger', { unexpected: true }]) {
    await t.test(JSON.stringify(value), async (t) => {
      const root = await fixture(t);
      const bytes = JSON.stringify(value);
      await writeFile(join(root, '.admission.json'), bytes);
      await assert.rejects(async () => createDetailAdmission(options(root)).claim());
      assert.equal(await readFile(join(root, '.admission.json'), 'utf8'), bytes);
    });
  }
});

test('symlink entries are refused rather than followed', async (t) => {
  const root = await fixture(t);
  const external = await fixture(t);
  await writeFile(join(external, 'permanent.dat'), 'outside data');
  try {
    await symlink(external, join(root, 'linked'), 'junction');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
      t.skip(`symlink fixture unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  await assert.rejects(async () => createDetailAdmission(options(root)).claim());
  assert.equal(await readFile(join(external, 'permanent.dat'), 'utf8'), 'outside data');
});

test('invalid options reject rather than silently disabling admission limits', async (t) => {
  const root = await fixture(t);
  const cases = [
    ['root', ''], ['root', null], ['root', 42],
    ...['maxStorageBytes', 'reserveBytes', 'minimumFreeBytes'].flatMap((key) =>
      [-1, NaN, Infinity, '1024'].map((value) => [key, value])),
    ...[0, -1, 1.5, NaN, Infinity, '12'].map((value) => ['maxPreparations', value]),
    ...[0, -1, NaN, Infinity, '1000'].map((value) => ['periodMs', value]),
    ['now', 42], ['freeBytes', 42],
  ];
  for (const [key, value] of cases) {
    await t.test(`${key}=${String(value)}`, async () => {
      await assert.rejects(async () => {
        const admission = createDetailAdmission(options(root, { [key]: value }));
        await admission.claim();
      });
    });
  }
});
