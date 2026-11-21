import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  REGIONAL_HEIGHT_ORIGINAL,
  REGIONAL_HEIGHT_SINGLE_CALL,
} from '../shaders/webgpu/regional-parent-elision.mjs';
import {
  ARCHIVE_SHA256,
  BLOB_EQUIVALENCE_REVISION,
  DAWN_NATIVE_X64_SHA256,
  DRY_PAIR,
  EXPAND_OFF_SHA256,
  EXPAND_ON_SHA256,
  RAY_COUNT,
  REFERENCE_HELPERS,
  REFERENCE_REVISION,
  REFERENCE_TRANSITIVE,
  ROOT_ENTRY,
  SUPPORTED_GPU_BACKEND,
  THREE_PACKAGE,
  authenticateRecordedInputs,
  buildExpandPairPrograms,
  compareRoleOutputs,
  parseHarnessArgs,
  prepareCpuGate,
  rebuildRecordsFromFieldV4,
  resolveArchivePath,
  resolveDawnPackageEntry,
  resolveReferenceRoot,
} from '../tools/earth-expand-pair-gpu.mjs';

const REFERENCE_ROOT = process.env.EARTH_EXPAND_PAIR_REFERENCE_ROOT || null;
const ARCHIVE = process.env.EARTH_EXPAND_PAIR_ARCHIVE || null;
const DAWN = process.env.EARTH_EXPAND_PAIR_DAWN || null;

function requirePortableInputs() {
  assert.ok(REFERENCE_ROOT && ARCHIVE,
    'Set EARTH_EXPAND_PAIR_REFERENCE_ROOT and EARTH_EXPAND_PAIR_ARCHIVE to absolute paths');
  return {
    reference: resolveReferenceRoot(REFERENCE_ROOT),
    archive: resolveArchivePath(ARCHIVE),
  };
}

test('CLI flags parse reference-root/archive/dawn/out/backend; unknown flags fail closed', () => {
  const parsed = parseHarnessArgs([
    'cpu',
    '--reference-root', 'D:/ref',
    '--archive', 'D:/a.zip',
    '--dawn', 'D:/webgpu/index.js',
    '--out', 'D:/out',
    '--backend', 'd3d12',
  ]);
  assert.equal(parsed.mode, 'cpu');
  assert.match(parsed.referenceRoot, /ref$/i);
  assert.match(parsed.archive, /a\.zip$/i);
  assert.match(parsed.dawn, /index\.js$/i);
  assert.match(parsed.out, /out$/i);
  assert.equal(parsed.backend, 'd3d12');
  assert.throws(() => parseHarnessArgs(['cpu', '--secret-path', 'x']), /Unknown flag/);
});

test('missing archive/reference/dawn inputs fail closed without hardcoded user paths', () => {
  assert.throws(() => resolveReferenceRoot(null), /--reference-root/);
  assert.throws(() => resolveArchivePath(null, { cwd: tmpdir() }), /--archive/);
  assert.throws(() => resolveDawnPackageEntry(null), /--dawn/);
  assert.throws(
    () => resolveDawnPackageEntry('D:/tmp/dawn.node'),
    /index\.js|Raw dawn\.node/i);
  assert.throws(
    () => resolveDawnPackageEntry('D:/tmp/webgpu/index.js', {
      verifyNativeSha: false, platform: 'linux', arch: 'x64',
    }),
    /non-Windows|unsupported Dawn platform/i);
  assert.throws(
    () => resolveDawnPackageEntry('D:/tmp/webgpu/index.js', {
      verifyNativeSha: false, platform: 'win32', arch: 'arm64',
    }),
    /unsupported Dawn arch/i);
  assert.throws(
    () => resolveDawnPackageEntry('D:/tmp/webgpu/index.js', {
      verifyNativeSha: false, backend: 'vulkan',
    }),
    /unsupported GPU backend/i);
});

test('pinned archive authenticates and rebuilt rays match recorded records.bin', async () => {
  const { reference, archive } = requirePortableInputs();
  assert.equal(reference.revision, REFERENCE_REVISION);
  assert.equal(reference.blobEquivalenceRevision, BLOB_EQUIVALENCE_REVISION);
  assert.equal(reference.helpers.fixture.sha256, REFERENCE_HELPERS.fixture.sha256);
  assert.equal(reference.helpers.probe.sha256, REFERENCE_HELPERS.probe.sha256);
  assert.equal(reference.helpers.fflate.sha256, REFERENCE_HELPERS.fflate.sha256);
  assert.equal(reference.transitive.reliefSource.sha256, REFERENCE_TRANSITIVE.reliefSource.sha256);
  assert.equal(reference.transitive.dawnOwner.sha256, REFERENCE_TRANSITIVE.dawnOwner.sha256);
  assert.equal(reference.threePackage.version, THREE_PACKAGE.version);
  assert.equal(reference.threePackage.integrity, THREE_PACKAGE.integrity);
  assert.match(reference.dependencyCommand, new RegExp(REFERENCE_REVISION));
  assert.match(reference.dependencyCommand, /core\.autocrlf=false/);
  assert.match(reference.dependencyCommand, /0\.160\.1/);
  const inputs = await authenticateRecordedInputs(archive, reference);
  assert.equal(inputs.archivePath, archive);
  const rebuilt = await rebuildRecordsFromFieldV4(inputs.fieldV4, reference);
  assert.deepEqual(rebuilt, inputs.records);
  assert.equal(inputs.records.length, RAY_COUNT * 32);
});

test('generated Expand OFF/ON hashes pin before any shader execution; only primary rewrite differs', async () => {
  const built = await buildExpandPairPrograms();
  assert.equal(built.expandHashes.off, EXPAND_OFF_SHA256);
  assert.equal(built.expandHashes.on, EXPAND_ON_SHA256);
  assert.equal(
    built.expand.candidate,
    built.expand.canonical.replace(REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL));
  assert.ok(built.programs.canonical.includes('airRootMain'));
  assert.ok(built.programs.control.includes('0.01,0.01'));
  assert.notEqual(built.programHashes.canonical, built.programHashes.candidate);
  assert.notEqual(built.programHashes.candidate, built.programHashes.control);
  assert.ok(ROOT_ENTRY.includes('intersectGlobalReliefDistance'));
});

test('negative controls: wet/wrong capability reject; Direct ignores earthExpandPairCoarse', async () => {
  const specular = await loadRayTransport('specular');
  const build = (extra) => specular.manifest.buildSpecularTransportWGSL(
    specular.ray, { ...DRY_PAIR, ...extra });
  assert.throws(() => build({ earthExpandPairCoarse: true, primaryWater: true,
    solarParentDirectionalBounds: false }), /dry point-pair/i);
  assert.throws(() => build({
    earthExpandPairCoarse: true,
    reliefSourceCapability: 'single-point-v3',
    pointSampleFusion: true,
  }), /dry point-pair/i);
  for (const value of [null, 0, 1, 'true']) {
    assert.throws(() => build({ earthExpandPairCoarse: value }), /boolean/i);
  }
  const direct = await loadRayTransport('direct');
  const graph = (extra) => direct.manifest.buildDirectTransportWGSL(
    direct.manifest.createRuntimeRaySourceProvider(direct.ray), {
      maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
      cloudTransport: false, reliefSourceCapability: 'point-pair-v3-v4', lineLighting: false,
      ...extra,
    });
  assert.deepEqual(graph({ earthExpandPairCoarse: true }), graph({ earthExpandPairCoarse: false }));
});

test('loader contract accepts absolute webgpu/index.js and rejects raw dawn.node', () => {
  assert.ok(DAWN, 'Set EARTH_EXPAND_PAIR_DAWN to absolute webgpu/index.js for this check');
  assert.throws(
    () => resolveDawnPackageEntry(join(DAWN, '../dist/win32-x64/dawn.node')),
    /index\.js|Raw dawn\.node/i);
  const resolved = resolveDawnPackageEntry(DAWN, { backend: SUPPORTED_GPU_BACKEND });
  assert.equal(resolved.dawn, DAWN);
  assert.equal(resolved.nativeSha256, DAWN_NATIVE_X64_SHA256);
  assert.equal(resolved.backend, 'd3d12');
  assert.ok(/win32-x64[/\\]dawn\.node$/i.test(resolved.nativePath));
});

test('CPU prepare gate writes Expand artifacts and documents package-entry loader contract', async () => {
  const { archive } = requirePortableInputs();
  const out = await mkdtemp(join(tmpdir(), 'earth-expand-pair-gpu-'));
  try {
    const report = await prepareCpuGate({
      referenceRoot: REFERENCE_ROOT,
      archivePath: archive,
      out,
    });
    assert.equal(report.passed, true);
    assert.equal(report.mode, 'cpu-prepare');
    assert.equal(report.gpuExecution, false);
    assert.equal(report.archiveSha256, ARCHIVE_SHA256);
    assert.equal(report.recordsRebuiltExact, true);
    assert.equal(report.referenceRevision, REFERENCE_REVISION);
    assert.equal(report.blobEquivalenceRevision, BLOB_EQUIVALENCE_REVISION);
    assert.equal(report.threePackage.version, THREE_PACKAGE.version);
    assert.equal(report.referenceTransitive.dawnOwner.sha256,
      REFERENCE_TRANSITIVE.dawnOwner.sha256);
    assert.equal(report.loaderContract.probe, 'runTerrainStorageProbe');
    assert.equal(report.loaderContract.import, 'import(pathToFileURL(dawn))');
    assert.deepEqual(report.loaderContract.requiredExports, ['create', 'globals']);
    assert.equal(report.loaderContract.nativeX64Sha256, DAWN_NATIVE_X64_SHA256);
    assert.equal(report.loaderContract.dawnProvided, false);
    assert.equal(report.deviceBackend.nonWindowsGpuClaim, false);
    assert.equal(report.deviceBackend.failClosed, true);
    assert.ok(report.missingInput?.kind === 'absolute-webgpu-index.js');
    assert.equal(report.expandHashes.off, EXPAND_OFF_SHA256);
    assert.equal(report.expandHashes.on, EXPAND_ON_SHA256);
    assert.ok(report.openGates.some((g) => /GPU bit-exact/i.test(g)));
    assert.ok(report.pins['expand-off.wgsl']);
    assert.ok(report.pins['expand-on.wgsl']);
    assert.ok(report.pins['canonical.wgsl']);
    assert.ok(report.pins['candidate.wgsl']);
    assert.ok(report.pins['control.wgsl']);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('compareRoleOutputs requires bit-exact candidate, finite roots, miss sentinel, and control delta', () => {
  const count = RAY_COUNT;
  const canonical = Buffer.alloc(count * 32);
  for (let i = 0; i < count; i++) {
    canonical.writeFloatLE(i < 144 ? 12.5 : -1, i * 32);
    for (let j = 1; j < 8; j++) canonical.writeFloatLE(j, i * 32 + j * 4);
  }
  const candidate = Buffer.from(canonical);
  const control = Buffer.from(canonical);
  for (let i = 0; i < 144; i++) control.writeFloatLE(-1, i * 32);
  assert.deepEqual(compareRoleOutputs(canonical, candidate, control), {
    positive: 144, misses: 288, controlChanged: 144, count,
  });
  const poisoned = Buffer.from(canonical);
  poisoned.writeFloatLE(0, 0);
  assert.throws(() => compareRoleOutputs(canonical, poisoned, control));
});
