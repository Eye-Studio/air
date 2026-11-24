import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageEntryPath, verifyNativeDemoPackage } from '../tools/verify-native-demo-package.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const root = fileURLToPath(new URL('../', import.meta.url));
const retained = path.resolve(root, '../release-validation/windows-demo-main-20261106-v1');

function entry(relative, kind, contents) {
  const bytes = Buffer.from(contents);
  return { path: relative, kind, bytes: bytes.length, sha256: sha256(bytes), contents: bytes };
}

async function packageFixture(t, mutate) {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'air-demo-verify-'));
  t.after(async () => rm(temporaryRoot, { recursive: true, force: true }));
  const directory = path.join(temporaryRoot, 'package');
  await mkdir(directory);
  const files = [
    entry('GROUND.exe', 'executable', 'MZ-fixture-executable\n'),
    entry('assets/lab/wall_plaster.jpg', 'asset', 'asset-bytes\n'),
    entry('notices/assets/README.md', 'existing-provenance', 'notice\n'),
  ];
  const manifest = {
    schemaVersion: 1,
    kind: 'ground-windows-demo-staging',
    publicationReady: false,
    dependencyAudit: { publicationReady: false, dynamicLoadsInspected: false },
    stagingRevision: 'a'.repeat(40),
    sourceIdentity: 'Staging HEAD only; not embedded binary source attestation',
    cargoReportSha256: 'b'.repeat(64),
    sourceDirty: false,
    artifact: { target: 'gl-native', features: ['native-jolt'], profile: { opt_level: '3' } },
    openGates: ['Third-party and asset redistribution rights', 'Clean-machine install and sustained performance'],
    entries: files.map(({ path: id, kind, bytes, sha256: digest }) => (
      { path: id, kind, bytes, sha256: digest })),
  };
  if (mutate) mutate({ temporaryRoot, directory, files, manifest });
  for (const file of files) {
    const target = path.join(directory, ...file.path.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.contents);
  }
  await writeFile(path.join(directory, 'package-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n');
  return { temporaryRoot, directory, files, manifest };
}

test('package entry paths reuse inventory rules and reject escapes', () => {
  assert.equal(packageEntryPath('GROUND.exe', 'executable'), 'GROUND.exe');
  assert.equal(packageEntryPath('assets/lab/wall_plaster.jpg', 'asset'), 'assets/lab/wall_plaster.jpg');
  assert.equal(packageEntryPath('notices/assets/README.md', 'existing-provenance'),
    'notices/assets/README.md');
  for (const bad of [
    ['../secret', 'asset'], ['assets/../x', 'asset'], ['assets\\x', 'asset'],
    ['assets//x', 'asset'], ['notices/../assets/README.md', 'existing-provenance'],
    ['game.exe', 'executable'], ['GROUND.exe', 'asset'], ['assets/x', 'existing-provenance'],
  ]) assert.throws(() => packageEntryPath(...bad));
});

test('verifies exact allowlisted inventory with size and SHA-256', async t => {
  const fixture = await packageFixture(t);
  const report = await verifyNativeDemoPackage(fixture.directory);
  assert.equal(report.publicationReady, false);
  assert.equal(report.kind, 'ground-windows-demo-staging');
  assert.match(report.sourceIdentity, /not embedded binary source attestation/);
  assert.equal(report.files, 3);
  assert.equal(report.bytes, fixture.files.reduce((n, file) => n + file.bytes, 0));
  assert.deepEqual(report.entries.map(entry => entry.path).sort(),
    fixture.files.map(file => file.path).sort());
  assert.match(report.scope, /not runtime, rights, launch/i);
  assert.ok(report.openGates.includes('Clean-machine install and sustained performance'));
});

test('rejects extras, omissions and content mismatches', async t => {
  const extra = await packageFixture(t);
  await writeFile(path.join(extra.directory, 'extra.bin'), 'unexpected');
  await assert.rejects(verifyNativeDemoPackage(extra.directory), /inventory mismatch/);

  const omitted = await packageFixture(t);
  await rm(path.join(omitted.directory, 'assets/lab/wall_plaster.jpg'));
  await assert.rejects(verifyNativeDemoPackage(omitted.directory), /inventory mismatch/);

  const mutated = await packageFixture(t);
  await writeFile(path.join(mutated.directory, 'GROUND.exe'), 'tampered-bytes');
  await assert.rejects(verifyNativeDemoPackage(mutated.directory), /Package integrity/);
});

test('rejects linked or reparse escapes inside the package tree', async t => {
  const fixture = await packageFixture(t);
  const outside = path.join(fixture.temporaryRoot, 'outside');
  await mkdir(outside);
  await writeFile(path.join(outside, 'wall_plaster.jpg'), 'secret');
  const lab = path.join(fixture.directory, 'assets/lab');
  await rm(lab, { recursive: true, force: true });
  // Prefer a directory junction on Windows; file symlinks need elevation.
  await symlink(outside, lab, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(verifyNativeDemoPackage(fixture.directory), /Linked path rejected/);
});

test('malformed or escaping manifests fail before touching external targets', async t => {
  const escaping = await packageFixture(t);
  const secret = path.join(escaping.temporaryRoot, 'secret.txt');
  await writeFile(secret, 'do-not-read');
  const before = await readFile(secret);
  const poisoned = {
    ...escaping.manifest,
    entries: [
      escaping.manifest.entries[0],
      { path: '../secret.txt', kind: 'asset', bytes: before.length, sha256: sha256(before) },
    ],
  };
  await writeFile(path.join(escaping.directory, 'package-manifest.json'),
    JSON.stringify(poisoned, null, 2) + '\n');
  await assert.rejects(verifyNativeDemoPackage(escaping.directory), /Invalid/);
  assert.deepEqual(await readFile(secret), before);

  const oversized = await packageFixture(t);
  await writeFile(path.join(oversized.directory, 'package-manifest.json'), 'x'.repeat(1024 * 1024 + 1));
  await assert.rejects(verifyNativeDemoPackage(oversized.directory), /Manifest exceeds budget/);

  const ready = await packageFixture(t, ({ manifest }) => { manifest.publicationReady = true; });
  await assert.rejects(verifyNativeDemoPackage(ready.directory), /publicationReady:false/);
});

test('retained windows-demo-main-20261106-v1 verifies when present (read-only)', async () => {
  try { await access(retained); }
  catch {
    // Original checkout package is not on this machine; synthetic coverage remains.
    return;
  }
  const info = await lstat(retained);
  assert.equal(info.isDirectory(), true);
  const report = await verifyNativeDemoPackage(retained);
  assert.equal(report.publicationReady, false);
  assert.equal(report.kind, 'ground-windows-demo-staging');
  assert.equal(report.files, 21);
  assert.equal(report.bytes, 80908536);
  const exe = report.entries.find(entry => entry.path === 'GROUND.exe');
  assert.equal(exe?.bytes, 19306496);
  assert.equal(exe?.sha256, '3aac70791156861809195edd2d56b376b307b46b804eebb100ac9e8143883caa');
  assert.match(report.sourceIdentity, /not embedded binary source attestation/);
});
