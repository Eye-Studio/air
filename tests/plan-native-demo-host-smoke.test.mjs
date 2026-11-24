import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  planNativeDemoHostSmoke,
  resolveVcImportPlan,
} from '../tools/plan-native-demo-host-smoke.mjs';
import { verifyNativeDemoPackage } from '../tools/verify-native-demo-package.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const root = fileURLToPath(new URL('../', import.meta.url));
const retained = path.resolve(root, '../release-validation/windows-demo-main-20261106-v1');

/** Metadata-only PE32+ with VC runtime imports; never executed. */
function windowsExecutableWithVc() {
  const pe = 0x80;
  const optional = pe + 24;
  const section = optional + 240;
  const raw = 0x400;
  const rva = offset => offset - raw + 0x1000;
  const directory = index => optional + 112 + index * 8;
  const bytes = Buffer.alloc(raw + 0x1000);
  bytes.writeUInt16LE(0x5a4d, 0);
  bytes.writeUInt32LE(pe, 0x3c);
  bytes.writeUInt32LE(0x4550, pe);
  bytes.writeUInt16LE(0x8664, pe + 4);
  bytes.writeUInt16LE(1, pe + 6);
  bytes.writeUInt16LE(240, pe + 20);
  bytes.writeUInt16LE(0x20b, optional);
  bytes.writeUInt32LE(raw, optional + 60);
  bytes.writeUInt32LE(16, optional + 108);
  bytes.write('.rdata', section, 'ascii');
  bytes.writeUInt32LE(0x1000, section + 8);
  bytes.writeUInt32LE(0x1000, section + 12);
  bytes.writeUInt32LE(0x1000, section + 16);
  bytes.writeUInt32LE(raw, section + 20);

  const names = ['KERNEL32.dll', 'MSVCP140.dll', 'VCRUNTIME140.dll', 'VCRUNTIME140_1.dll'];
  const nameBase = raw + 0x200;
  let nameCursor = nameBase;
  const nameRvas = [];
  for (const name of names) {
    nameRvas.push(rva(nameCursor));
    bytes.write(name + '\0', nameCursor, 'ascii');
    nameCursor += name.length + 1;
  }
  const importTable = raw;
  const descriptorBytes = (names.length + 1) * 20;
  bytes.writeUInt32LE(rva(importTable), directory(1));
  bytes.writeUInt32LE(descriptorBytes, directory(1) + 4);
  for (let i = 0; i < names.length; i++) {
    const descriptor = importTable + i * 20;
    bytes.writeUInt32LE(rva(raw + 0x800), descriptor);
    bytes.writeUInt32LE(nameRvas[i], descriptor + 12);
  }
  bytes.writeUInt32LE(rva(raw + 0x100), directory(13));
  bytes.writeUInt32LE(32, directory(13) + 4);
  return bytes;
}

function entry(relative, kind, contents) {
  const bytes = Buffer.isBuffer(contents) ? contents : Buffer.from(contents);
  return { path: relative, kind, bytes: bytes.length, sha256: sha256(bytes), contents: bytes };
}

async function packageFixture(t, { executableBytes, dependencyAudit } = {}) {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'air-demo-host-plan-'));
  t.after(async () => rm(temporaryRoot, { recursive: true, force: true }));
  const directory = path.join(temporaryRoot, 'package');
  await mkdir(directory);
  const exe = executableBytes
    ? entry('GROUND.exe', 'executable', executableBytes)
    : entry('GROUND.exe', 'executable', 'MZ-fixture-executable\n');
  const files = [
    exe,
    entry('assets/lab/wall_plaster.jpg', 'asset', 'asset-bytes\n'),
    entry('notices/assets/README.md', 'existing-provenance', 'notice\n'),
  ];
  const audit = dependencyAudit ?? {
    publicationReady: false,
    dynamicLoadsInspected: false,
    machine: 'x64',
    vcRuntimeNames: ['msvcp140.dll', 'vcruntime140.dll'],
    systemContractNames: ['kernel32.dll'],
    unclassifiedNames: [],
    staticVcImportsAbsent: false,
  };
  const manifest = {
    schemaVersion: 1,
    kind: 'ground-windows-demo-staging',
    publicationReady: false,
    dependencyAudit: audit,
    stagingRevision: 'e'.repeat(40),
    sourceIdentity: 'Staging HEAD only; not embedded binary source attestation',
    cargoReportSha256: 'f'.repeat(64),
    sourceDirty: false,
    artifact: { target: 'gl-native', features: ['native-jolt'], profile: { opt_level: '3' } },
    openGates: ['Third-party and asset redistribution rights', 'Clean-machine install and sustained performance'],
    entries: files.map(({ path: id, kind, bytes, sha256: digest }) => (
      { path: id, kind, bytes, sha256: digest })),
  };
  for (const file of files) {
    const target = path.join(directory, ...file.path.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, file.contents);
  }
  await writeFile(path.join(directory, 'package-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n');
  return { temporaryRoot, directory, files, manifest, exe };
}

async function snapshotPackage(directory) {
  const names = (await readdir(directory, { recursive: true }))
    .map(name => String(name).split(path.sep).join('/'))
    .sort();
  const files = {};
  for (const name of names) {
    const full = path.join(directory, ...name.split('/'));
    try { files[name] = sha256(await readFile(full)); }
    catch { /* directory entries */ }
  }
  return files;
}

test('resolveVcImportPlan prefers PE bytes and falls back to manifest audit', () => {
  const pe = windowsExecutableWithVc();
  const fromPe = resolveVcImportPlan(pe, null);
  assert.equal(fromPe.importSource, 'pe-bytes');
  assert.deepEqual(fromPe.neededVcImports,
    ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll']);
  assert.equal(fromPe.staticVcImportsAbsent, false);
  assert.equal(fromPe.dynamicLoadsInspected, false);

  const fromManifest = resolveVcImportPlan(Buffer.from('MZ-not-pe'), {
    machine: 'x64',
    vcRuntimeNames: ['vcruntime140.dll'],
    systemContractNames: [],
    unclassifiedNames: [],
    staticVcImportsAbsent: false,
  });
  assert.equal(fromManifest.importSource, 'manifest-dependencyAudit');
  assert.deepEqual(fromManifest.neededVcImports, ['vcruntime140.dll']);

  const missing = resolveVcImportPlan(Buffer.from('MZ-not-pe'), null);
  assert.equal(missing.importSource, 'unavailable');
  assert.deepEqual(missing.neededVcImports, []);
});

test('plans clean-host smoke from verified PE fixture without mutating package', async t => {
  const fixture = await packageFixture(t, { executableBytes: windowsExecutableWithVc() });
  const before = await snapshotPackage(fixture.directory);
  const plan = await planNativeDemoHostSmoke(fixture.directory);
  assert.equal(plan.publicationReady, false);
  assert.equal(plan.cleanMachineAccepted, false);
  assert.equal(plan.kind, 'ground-windows-demo-clean-host-smoke-plan');
  assert.equal(plan.executable.sha256, fixture.exe.sha256);
  assert.equal(plan.executable.bytes, fixture.exe.bytes);
  assert.equal(plan.vcRuntime.importSource, 'pe-bytes');
  assert.ok(plan.vcRuntime.neededVcImports.includes('msvcp140.dll'));
  assert.equal(plan.backendEvidence.vulkan.separateFromDx12, true);
  assert.equal(plan.backendEvidence.dx12.separateFromVulkan, true);
  assert.ok(plan.backendEvidence.dx12.dxc.pairRequired.includes('dxcompiler.dll'));
  assert.ok(plan.backendEvidence.dx12.fxc.status === 'unexecuted');
  assert.equal(plan.hostConstraints.noDeveloperCache.required, true);
  assert.equal(plan.hostConstraints.unsignedOrQuarantined.required, true);
  assert.equal(plan.hostConstraints.nonAdmin.required, true);
  assert.equal(plan.hostConstraints.arbitraryCwd.required, true);
  assert.ok(plan.checks.every(check => check.status === 'planned' && check.executed === false));
  assert.ok(plan.checks.some(check => check.id === 'frame-vulkan'));
  assert.ok(plan.checks.some(check => check.id === 'frame-dx12-dxc'));
  assert.ok(plan.checks.some(check => check.id === 'frame-dx12-fxc'));
  assert.ok(plan.checks.some(check => check.id === 'arbitrary-cwd'));
  assert.ok(plan.prohibitedActions.includes('launch-GROUND.exe'));
  assert.ok(plan.prohibitedActions.includes('SteamCMD'));
  assert.ok(plan.prohibitedActions.includes('supply-runtime-DLLs'));
  assert.match(plan.scope, /never launches/i);
  assert.equal(plan.publicationReady, false);
  const serialized = JSON.stringify(plan);
  assert.doesNotMatch(serialized, /password|token|secret|api[_-]?key/i);
  assert.deepEqual(await snapshotPackage(fixture.directory), before);
  // Still verifies after planning; planner is read-only.
  const verified = await verifyNativeDemoPackage(fixture.directory);
  assert.equal(verified.publicationReady, false);
});

test('non-PE fixture uses manifest VC audit and keeps publicationReady false', async t => {
  const fixture = await packageFixture(t);
  const plan = await planNativeDemoHostSmoke(fixture.directory);
  assert.equal(plan.vcRuntime.importSource, 'manifest-dependencyAudit');
  assert.deepEqual(plan.vcRuntime.neededVcImports, ['msvcp140.dll', 'vcruntime140.dll']);
  assert.equal(plan.publicationReady, false);
  assert.equal(plan.cleanMachineAccepted, false);
  assert.ok(plan.openGates.some(gate => /planned-only/i.test(gate)));
});

test('rejects packages that fail verifyNativeDemoPackage', async t => {
  const fixture = await packageFixture(t, { executableBytes: windowsExecutableWithVc() });
  await writeFile(path.join(fixture.directory, 'extra.bin'), 'unexpected');
  await assert.rejects(planNativeDemoHostSmoke(fixture.directory), /inventory mismatch/);
});

test('retained windows-demo-main-20261106-v1 plans when present (read-only, no launch)', async () => {
  try { await access(retained); }
  catch {
    // Package absent on this host; synthetic coverage remains.
    return;
  }
  const info = await lstat(retained);
  assert.equal(info.isDirectory(), true);
  const before = await snapshotPackage(retained);
  const plan = await planNativeDemoHostSmoke(retained);
  assert.equal(plan.publicationReady, false);
  assert.equal(plan.cleanMachineAccepted, false);
  assert.equal(plan.executable.path, 'GROUND.exe');
  assert.equal(plan.executable.bytes, 19306496);
  assert.equal(plan.executable.sha256,
    '3aac70791156861809195edd2d56b376b307b46b804eebb100ac9e8143883caa');
  assert.ok(plan.vcRuntime.neededVcImports.length >= 1
    || plan.vcRuntime.importSource === 'pe-bytes');
  assert.equal(plan.backendEvidence.vulkan.status, 'unexecuted');
  assert.equal(plan.backendEvidence.dx12.dxc.status, 'unexecuted');
  assert.ok(plan.prohibitedActions.includes('launch-GROUND.exe'));
  assert.deepEqual(await snapshotPackage(retained), before);
});
