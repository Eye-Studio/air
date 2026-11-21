import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync,
} from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import {
  REGIONAL_HEIGHT_ORIGINAL,
  REGIONAL_HEIGHT_SINGLE_CALL,
} from '../shaders/webgpu/regional-parent-elision.mjs';
import { runOwnedProcess } from './helpers/owned-process-deadline.mjs';

/** Proven packet/ray archive from the pinned historical GPU fixture. */
export const ARCHIVE_SHA256 =
  'df5c03b8abc4d8947e8fc567b09eac59963992b00604de23995bbb7c7cbf8e3a';
export const ARCHIVE_BYTES = 21514650;
export const ARCHIVE_ROOT = 'point-pair-v3-fast-path-gpu-20261116/';
export const LOCAL_ARCHIVE_REL =
  'docs/evidence/point-pair-v3-fast-path-gpu-20261116.zip';
/**
 * Reachable reference on origin/codex/packed-light-shadow-release.
 * Direct helpers + Dawn owner blobs equal e85b78ecdf68146a2b21afe73c61676314dd694c.
 */
export const REFERENCE_REVISION =
  '725e25ab8b7838c934e40f27511f6362f4c8b36d';
/** Historical blob-equivalence revision (helpers/Dawn owner/archive pins). */
export const BLOB_EQUIVALENCE_REVISION =
  'e85b78ecdf68146a2b21afe73c61676314dd694c';
/** Existing compatible three package that owns the pinned fflate bytes. */
export const THREE_PACKAGE = Object.freeze({
  name: 'three',
  version: '0.160.1',
  resolved: 'https://registry.npmjs.org/three/-/three-0.160.1.tgz',
  integrity:
    'sha512-Bgl2wPJypDOZ1stAxwfWAcJ0WQf7QzlptsxkjYiURPz+n5k4RBDLsq+6f9Y75TYxn6aHLcWz+JNmwTOXWrQTBQ==',
  fflateRel: 'node_modules/three/examples/jsm/libs/fflate.module.js',
});
export const REFERENCE_HELPERS = Object.freeze({
  fixture: Object.freeze({
    rel: 'tools/helpers/point-statistics-memo-pair-fixture.mjs',
    sha256: '54f449d7ac769386eccebbe3eaa4651aebd8becbb436036b34a2ce2a0e8b3a0e',
    bytes: 1890,
  }),
  probe: Object.freeze({
    rel: 'tools/helpers/terrain-storage-probe-gpu.mjs',
    sha256: 'fd6f4e88a7bf4d9c075ffa4289fb8fd13adefce6920417a5437fffdeea8b3f16',
    bytes: 2898,
  }),
  fflate: Object.freeze({
    rel: 'node_modules/three/examples/jsm/libs/fflate.module.js',
    sha256: '5686c3d02432a47d8e31f16cabc2d725bbf4531a3abb37cc6fd00142256e3730',
    bytes: 83291,
  }),
});
/** Transitive imports of the two direct helpers at REFERENCE_REVISION. */
export const REFERENCE_TRANSITIVE = Object.freeze({
  reliefSource: Object.freeze({
    rel: 'engine/terrain/relief-source-capability.mjs',
    sha256: '8d31839d7438a5d71e7f81e7d3109f0f2830483b98f034fa8283a21c7565a5f6',
    bytes: 10520,
    importedBy: 'fixture',
  }),
  dawnOwner: Object.freeze({
    rel: 'tools/dawn-runtime-owner.mjs',
    sha256: '3fa4c7eb52bafc3b173153a5fdd37dc0c6be023aedf54e13413706723685054c',
    bytes: 397,
    importedBy: 'probe',
  }),
});
/** f5ecf4318 dry pair Specular Expand, flag-off / flag-on. */
export const EXPAND_OFF_SHA256 =
  '6394685563bbdea40d1d16f40dc7a330a8650c99e45a0ab3fd497d689267ae22';
export const EXPAND_ON_SHA256 =
  'adcb7e3b9b7e4d174039ab82e60a81fe4faf531a204eb7bfb11f224a78ec14ca';
export const FRAME_SHA256 =
  'fbf54d2c1cc4b332cead94ed951048a71d4765c5fb2a4e82d70d140f9ae0d23b';
export const RECORDS_SHA256 =
  '8964bfd4a670a8b21ed542eb5c4d8081c93d2005c8317e7392d4a981319c1cfb';
export const FIELD_V3_SHA256 =
  '2da1976d1e3ff24285cd45ec3d4b0131bc6313a6b8c840cd7670b592ddda8fc6';
export const FIELD_V4_SHA256 =
  'af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67';
export const DEADLINE_MS = 120000;
export const RAY_COUNT = 432;
/** Only authenticated Windows x64 Dawn addon; other platforms fail closed. */
export const SUPPORTED_DAWN_PLATFORM = 'win32';
export const SUPPORTED_DAWN_ARCH = 'x64';
export const SUPPORTED_GPU_BACKEND = 'd3d12';
export const DAWN_NATIVE_X64_SHA256 =
  '75fff5db8a7541ad7a2d22c468e6f8bc3614b87c3b649c8ce712f7f5148ef338';
export const DAWN_NATIVE_X64_REL = 'dist/win32-x64/dawn.node';

export const DRY_PAIR = Object.freeze({
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  globalRelief: true,
  reliefSourceCapability: 'point-pair-v3-v4',
  reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true,
  lineLighting: false,
  cloudTransport: false,
});

/** Same root/sample entry shape as the proven terrain-storage probe. */
export const ROOT_ENTRY = `
@group(1) @binding(30) var<storage,read> airRootInputs:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airRootResults:array<vec4f>;
@compute @workgroup_size(1)
fn airRootMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&airRootInputs)/2u){return;}
  let p=airRootInputs[gid.x*2u];let ray=airRootInputs[gid.x*2u+1u];
  let root=intersectGlobalReliefDistance(p.xyz,ray.xyz,0.01,ray.w);
  airRootResults[gid.x*2u]=vec4f(root,0.0,0.0,1.0);
  let tangent=min(length(ray.xyz),length(cross(normalize(p.xyz-uBodyCenter()),ray.xyz)));
  airRootResults[gid.x*2u+1u]=globalReliefTraceSample(p.xyz,ray.xyz,tangent);
}`;

const sha = (value) => createHash('sha256').update(value).digest('hex');
const floats = async (path) => {
  const b = await readFile(path);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};

export function parseHarnessArgs(argv) {
  const out = {
    mode: null,
    referenceRoot: null,
    archive: null,
    dawn: null,
    out: null,
    backend: null,
    positionals: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      assert.ok(i + 1 < argv.length, `Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '--reference-root') out.referenceRoot = resolve(next());
    else if (arg === '--archive') out.archive = resolve(next());
    else if (arg === '--dawn') out.dawn = resolve(next());
    else if (arg === '--out') out.out = resolve(next());
    else if (arg === '--backend') out.backend = String(next());
    else if (arg.startsWith('--')) {
      throw new Error(`Unknown flag ${arg}`);
    } else {
      out.positionals.push(arg);
    }
  }
  out.mode = out.positionals[0] || 'cpu';
  return out;
}

export function readGitHead(root) {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) return null;
  return String(result.stdout || '').trim() || null;
}

export function readGitBlob(root, revision, rel) {
  const result = spawnSync('git', ['show', `${revision}:${rel}`], {
    cwd: root,
    encoding: null,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) return null;
  return Buffer.from(result.stdout || []);
}

export function authenticatePinnedBytes(bytes, pin, label = pin.rel) {
  assert.ok(Buffer.isBuffer(bytes), `Missing bytes for ${label}`);
  assert.equal(bytes.length, pin.bytes, label);
  assert.equal(sha(bytes), pin.sha256, label);
  return { sha256: pin.sha256, bytes: pin.bytes, rel: pin.rel };
}

/**
 * Authenticate a reference path by exact SHA. Git-tracked helpers use the
 * exact REFERENCE_REVISION blob (fail closed if missing/mismatched); fflate
 * uses the on-disk three@0.160.1 package file under the reference root.
 */
export function authenticateReferenceHelper(root, helper, {
  revision = REFERENCE_REVISION,
  importRoot = root,
  useGitBlob = helper.rel !== REFERENCE_HELPERS.fflate.rel,
} = {}) {
  let bytes = null;
  let source = 'filesystem';
  if (useGitBlob) {
    bytes = readGitBlob(root, revision, helper.rel);
    assert.ok(bytes, `Exact missing git blob ${revision}:${helper.rel}`);
    source = `git:${revision}`;
  } else {
    const path = join(root, helper.rel);
    assert.ok(existsSync(path), `Reference helper missing: ${path}`);
    bytes = readFileSync(path);
  }
  const auth = authenticatePinnedBytes(bytes, helper);
  const importPath = join(importRoot, helper.rel);
  mkdirSync(dirname(importPath), { recursive: true });
  writeFileSync(importPath, bytes);
  assert.equal(sha(readFileSync(importPath)), helper.sha256, helper.rel);
  return { ...auth, path: importPath, source };
}

export function referenceCheckoutInstructions(referenceRoot = '<abs-reference-root>') {
  return [
    `git -c core.autocrlf=false fetch origin ${REFERENCE_REVISION}`,
    `git -c core.autocrlf=false worktree add ${referenceRoot} ${REFERENCE_REVISION}`,
    `git -C ${referenceRoot} rev-parse HEAD  # expect ${REFERENCE_REVISION}`,
    `place existing ${THREE_PACKAGE.name}@${THREE_PACKAGE.version} at ${referenceRoot}/${THREE_PACKAGE.fflateRel.replace(/fflate\.module\.js$/, '')} (resolved ${THREE_PACKAGE.resolved}; integrity ${THREE_PACKAGE.integrity}); fflate SHA256 ${REFERENCE_HELPERS.fflate.sha256}`,
    `archive/helpers/Dawn-owner blobs equal ${BLOB_EQUIVALENCE_REVISION}; do not retarget pins`,
  ].join('\n');
}

/**
 * Explicit absolute reference checkout. Authenticates helper + transitive
 * import SHAs at REFERENCE_REVISION and records exact HEAD.
 */
export function resolveReferenceRoot(explicit) {
  assert.ok(explicit, 'Exact missing input: --reference-root <absolute-verified-checkout>');
  assert.ok(isAbsolute(explicit), 'Reference root must be absolute');
  assert.ok(existsSync(explicit), `Reference root missing: ${explicit}`);
  const head = readGitHead(explicit);
  assert.ok(head, 'Reference root must be a git checkout (rev-parse HEAD)');
  assert.equal(head, REFERENCE_REVISION,
    `Reference root HEAD ${head} != verified ${REFERENCE_REVISION}`);
  const importRoot = mkdtempSync(join(tmpdir(), 'earth-expand-ref-'));
  const helpers = {};
  for (const [name, helper] of Object.entries(REFERENCE_HELPERS)) {
    helpers[name] = authenticateReferenceHelper(explicit, helper, { importRoot });
  }
  const transitive = {};
  for (const [name, pin] of Object.entries(REFERENCE_TRANSITIVE)) {
    transitive[name] = authenticateReferenceHelper(explicit, pin, { importRoot });
  }
  return {
    root: explicit,
    importRoot,
    revision: head,
    revisionVerified: true,
    blobEquivalenceRevision: BLOB_EQUIVALENCE_REVISION,
    threePackage: THREE_PACKAGE,
    helpers,
    transitive,
    dependencyCommand: referenceCheckoutInstructions(explicit),
  };
}

export function resolveArchivePath(explicit, {
  cwd = process.cwd(),
} = {}) {
  if (explicit) {
    assert.ok(isAbsolute(explicit), 'Archive path must be absolute');
    assert.ok(existsSync(explicit), `Archive missing: ${explicit}`);
    return explicit;
  }
  const local = resolve(cwd, LOCAL_ARCHIVE_REL);
  if (existsSync(local)) return local;
  throw new Error(
    `Exact missing input: --archive <absolute-zip> (or place ${LOCAL_ARCHIVE_REL}); SHA256 ${ARCHIVE_SHA256}`);
}

/**
 * Probe loader contract: absolute webgpu/index.js (exports create/globals),
 * not a raw dawn.node path. Fail closed outside authenticated win32-x64 addon.
 */
export function resolveDawnPackageEntry(explicit, {
  verifyNativeSha = true,
  platform = process.platform,
  arch = process.arch,
  backend = SUPPORTED_GPU_BACKEND,
} = {}) {
  assert.ok(explicit, 'Exact missing input: --dawn <absolute-webgpu/index.js>');
  assert.ok(isAbsolute(explicit), 'Dawn package entry must be absolute');
  assert.ok(!/dawn\.node$/i.test(explicit),
    'Raw dawn.node is invalid; runTerrainStorageProbe imports create/globals from index.js');
  assert.ok(/index\.js$/i.test(explicit),
    'Dawn argument must be package JS entry (…/webgpu/index.js), not raw dawn.node');
  assert.equal(backend, SUPPORTED_GPU_BACKEND,
    `Unknown/unsupported GPU backend ${backend}; only ${SUPPORTED_GPU_BACKEND} is authenticated`);
  assert.equal(platform, SUPPORTED_DAWN_PLATFORM,
    `Unknown/unsupported Dawn platform ${platform}; only ${SUPPORTED_DAWN_PLATFORM}/${SUPPORTED_DAWN_ARCH} addon SHA is authenticated (no non-Windows GPU claim)`);
  assert.equal(arch, SUPPORTED_DAWN_ARCH,
    `Unknown/unsupported Dawn arch ${arch}; only ${SUPPORTED_DAWN_PLATFORM}/${SUPPORTED_DAWN_ARCH} addon SHA is authenticated`);
  assert.ok(existsSync(explicit), `Dawn package entry missing: ${explicit}`);
  let nativePath = null;
  let nativeSha256 = null;
  if (verifyNativeSha) {
    nativePath = join(dirname(explicit), DAWN_NATIVE_X64_REL);
    assert.ok(existsSync(nativePath), `Package-local native missing: ${nativePath}`);
    nativeSha256 = sha(readFileSync(nativePath));
    assert.equal(nativeSha256, DAWN_NATIVE_X64_SHA256);
  }
  return {
    dawn: explicit,
    nativePath,
    nativeSha256,
    platform,
    arch,
    backend,
  };
}

export async function loadArchiveFiles(archivePath, reference) {
  assert.ok(reference?.helpers?.fflate?.path, 'referenceRoot required for fflate helper');
  const bytes = await readFile(archivePath);
  assert.equal(bytes.length, ARCHIVE_BYTES);
  assert.equal(sha(bytes), ARCHIVE_SHA256);
  const fflateUrl = pathToFileURL(reference.helpers.fflate.path).href;
  const { unzipSync } = await import(fflateUrl);
  const files = unzipSync(bytes);
  const read = (name) => {
    const key = ARCHIVE_ROOT + name;
    assert.ok(files[key], key);
    return Buffer.from(files[key]);
  };
  return { archivePath, bytes, read };
}

export async function authenticateRecordedInputs(archivePath, reference) {
  const { read, archivePath: path } = await loadArchiveFiles(archivePath, reference);
  const frame = read('probe/frame.bin');
  const records = read('probe/records.bin');
  const fieldV3 = read('probe/field-v3.bin');
  const fieldV4 = read('probe/field-v4.bin');
  assert.equal(sha(frame), FRAME_SHA256);
  assert.equal(sha(records), RECORDS_SHA256);
  assert.equal(sha(fieldV3), FIELD_V3_SHA256);
  assert.equal(sha(fieldV4), FIELD_V4_SHA256);
  assert.equal(frame.length, 512);
  assert.equal(records.length, RAY_COUNT * 32);
  assert.equal(fieldV3.readFloatLE(0), 3);
  assert.equal(fieldV4.readFloatLE(0), 4);
  return { archivePath: path, frame, records, fieldV3, fieldV4 };
}

export async function rebuildRecordsFromFieldV4(fieldV4Bytes, reference) {
  assert.ok(reference?.helpers?.fixture?.path, 'referenceRoot required for memo fixture');
  const helperUrl = pathToFileURL(reference.helpers.fixture.path).href;
  const { buildMemoRootRecords } = await import(helperUrl);
  const field = new Float32Array(
    fieldV4Bytes.buffer, fieldV4Bytes.byteOffset, fieldV4Bytes.byteLength / 4);
  const rebuilt = buildMemoRootRecords(field);
  return Buffer.from(rebuilt.buffer, rebuilt.byteOffset, rebuilt.byteLength);
}

export async function buildExpandPairPrograms() {
  const host = await loadRayTransport('specular');
  const build = (overrides) => host.manifest.buildSpecularTransportWGSL(
    host.ray, { ...DRY_PAIR, ...overrides });
  const offGraph = build({ earthExpandPairCoarse: false });
  const onGraph = build({ earthExpandPairCoarse: true });
  const file = 'specular-expand.wgsl';
  const canonical = offGraph.files[file];
  const candidate = onGraph.files[file];
  assert.equal(sha(canonical), EXPAND_OFF_SHA256);
  assert.equal(sha(candidate), EXPAND_ON_SHA256);
  assert.equal(
    candidate,
    canonical.replace(REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL));
  for (const name of Object.keys(offGraph.files)) {
    if (name !== file) assert.equal(onGraph.files[name], offGraph.files[name], name);
  }
  assert.deepEqual(build({}), offGraph);
  assert.deepEqual(build({ earthExpandPairCoarse: undefined }), offGraph);
  assert.deepEqual(build({ regionalParentElision: true }), offGraph);
  const selector = host.window.EngineWgslModuleSelector;
  const programs = {
    canonical: selector.selectStageModuleSource(canonical + ROOT_ENTRY, 'airRootMain'),
    candidate: selector.selectStageModuleSource(candidate + ROOT_ENTRY, 'airRootMain'),
    control: selector.selectStageModuleSource(
      candidate + ROOT_ENTRY.replace(
        'p.xyz,ray.xyz,0.01,ray.w', 'p.xyz,ray.xyz,0.01,0.01'),
      'airRootMain'),
  };
  assert.notEqual(programs.control, programs.candidate);
  assert.ok(programs.canonical.includes('intersectGlobalReliefDistance'));
  assert.ok(programs.canonical.includes('globalReliefTraceSample'));
  return {
    host,
    offGraph,
    onGraph,
    file,
    expand: { canonical, candidate },
    expandHashes: { off: EXPAND_OFF_SHA256, on: EXPAND_ON_SHA256 },
    programs,
    programHashes: {
      canonical: sha(programs.canonical),
      candidate: sha(programs.candidate),
      control: sha(programs.control),
    },
  };
}

function summarizeOutputs(bytes) {
  assert.equal(bytes.length, RAY_COUNT * 32);
  let positive = 0, misses = 0;
  for (let i = 0; i < RAY_COUNT; i++) {
    const root = bytes.readFloatLE(i * 32);
    assert.ok(Number.isFinite(root));
    if (root >= 0) positive++;
    else {
      assert.equal(root, -1);
      misses++;
    }
    for (let j = 0; j < 8; j++) {
      assert.ok(Number.isFinite(bytes.readFloatLE(i * 32 + j * 4)));
    }
  }
  return { positive, misses };
}

export function compareRoleOutputs(canonical, candidate, control) {
  assert.deepEqual(candidate, canonical);
  const summary = summarizeOutputs(canonical);
  let controlChanged = 0;
  for (let i = 0; i < RAY_COUNT; i++) {
    if (control.readUInt32LE(i * 32) !== canonical.readUInt32LE(i * 32)) {
      controlChanged++;
    }
  }
  assert.ok(summary.positive > 0);
  assert.ok(summary.misses > 0);
  assert.ok(controlChanged > 0);
  return { ...summary, controlChanged, count: RAY_COUNT };
}

export async function prepareCpuGate({
  referenceRoot,
  archivePath,
  out,
  dawn = null,
  backend = SUPPORTED_GPU_BACKEND,
} = {}) {
  assert.ok(out && isAbsolute(out), 'Absolute output directory required (--out)');
  const reference = resolveReferenceRoot(referenceRoot);
  const archive = resolveArchivePath(archivePath);
  await mkdir(out, { recursive: true });
  const inputs = await authenticateRecordedInputs(archive, reference);
  const rebuilt = await rebuildRecordsFromFieldV4(inputs.fieldV4, reference);
  assert.deepEqual(rebuilt, inputs.records);
  const built = await buildExpandPairPrograms();
  const pins = {};
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value)
      : Buffer.isBuffer(value) ? value
        : Buffer.from(JSON.stringify(value, null, 2));
    await writeFile(join(out, name), b, { flag: 'wx' });
    pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  await save('frame.bin', inputs.frame);
  await save('records.bin', inputs.records);
  await save('field-v3.bin', inputs.fieldV3);
  await save('field-v4.bin', inputs.fieldV4);
  await save('expand-off.wgsl', built.expand.canonical);
  await save('expand-on.wgsl', built.expand.candidate);
  for (const [name, code] of Object.entries(built.programs)) {
    await save(`${name}.wgsl`, code);
  }
  let dawnResolution = null;
  let dawnError = null;
  if (dawn) {
    try {
      dawnResolution = resolveDawnPackageEntry(dawn, { backend });
    } catch (error) {
      dawnError = String(error?.message || error);
    }
  }
  const report = {
    passed: true,
    mode: 'cpu-prepare',
    revision: readGitHead(process.cwd()) || null,
    mechanismRevisionPin: 'f5ecf43180a67ef97e316bb88e1a79bc56fe8dcb',
    mechanism: 'earthExpandPairCoarse on specular-expand.wgsl',
    archivePath: inputs.archivePath,
    archiveSha256: ARCHIVE_SHA256,
    referenceRoot: reference.root,
    referenceRevision: reference.revision,
    referenceRevisionVerified: reference.revisionVerified,
    blobEquivalenceRevision: reference.blobEquivalenceRevision,
    threePackage: reference.threePackage,
    referenceHelpers: Object.fromEntries(
      Object.entries(reference.helpers).map(([k, v]) => [k, {
        rel: v.rel, sha256: v.sha256, bytes: v.bytes, source: v.source,
      }])),
    referenceTransitive: Object.fromEntries(
      Object.entries(reference.transitive).map(([k, v]) => [k, {
        rel: v.rel, sha256: v.sha256, bytes: v.bytes, source: v.source,
      }])),
    dependencyCommand: reference.dependencyCommand,
    expandHashes: built.expandHashes,
    programHashes: built.programHashes,
    recordsRebuiltExact: true,
    gpuExecution: false,
    deviceBackend: {
      supported: SUPPORTED_GPU_BACKEND,
      requested: backend,
      platform: process.platform,
      arch: process.arch,
      failClosed: true,
      nonWindowsGpuClaim: false,
    },
    loaderContract: {
      probe: 'runTerrainStorageProbe',
      import: 'import(pathToFileURL(dawn))',
      requiredExports: ['create', 'globals'],
      argument: 'absolute webgpu/index.js via --dawn (not raw dawn.node)',
      nativeX64Rel: DAWN_NATIVE_X64_REL,
      nativeX64Sha256: DAWN_NATIVE_X64_SHA256,
      supportedPlatform: `${SUPPORTED_DAWN_PLATFORM}/${SUPPORTED_DAWN_ARCH}`,
      dawnProvided: Boolean(dawn),
      dawnResolved: dawnResolution,
      dawnError,
    },
    missingInput: dawnResolution ? null : {
      kind: 'absolute-webgpu-index.js',
      detail: 'Exact missing or unresolved --dawn <absolute-webgpu/index.js>; GPU mode: node tools/earth-expand-pair-gpu.mjs gpu --reference-root <abs> --archive <abs> --dawn <abs-webgpu/index.js> --out <abs>',
      dawnError,
    },
    openGates: [
      'GPU bit-exact field/ray outputs vs flag-off',
      'boundary/missing fallback GPU witnesses',
      'negative-control shortened-ray GPU delta',
      'Expand image/frame-time gates',
      'timestamp microbench (distinct from Expand image/frame-time)',
    ],
    pins,
    scope: 'Authenticated recorded v3/v4 packets/rays and generated Expand OFF/ON before shader execution; not GPU/visual/FPS acceptance',
  };
  await save('report.json', report);
  return report;
}

async function runGpuProbe({
  dawnArg,
  fieldV3Path,
  fieldV4Path,
  uniformPath,
  out,
  referenceRoot,
  backend = SUPPORTED_GPU_BACKEND,
}) {
  await mkdir(out, { recursive: true });
  const reference = resolveReferenceRoot(referenceRoot);
  const { dawn, nativePath, nativeSha256, platform, arch } =
    resolveDawnPackageEntry(dawnArg, { backend });
  const probeUrl = pathToFileURL(reference.helpers.probe.path).href;
  const { runTerrainStorageProbe } = await import(probeUrl);
  const fields = [await floats(fieldV3Path), await floats(fieldV4Path)];
  const uniforms = await floats(uniformPath);
  assert.deepEqual(fields.map((f) => f[0]), [3, 4]);
  assert.equal(uniforms.byteLength, 512);
  const helperUrl = pathToFileURL(reference.helpers.fixture.path).href;
  const { buildMemoRootRecords } = await import(helperUrl);
  const input = buildMemoRootRecords(fields[1]);
  const count = input.length / 8;
  assert.equal(count, RAY_COUNT);
  const built = await buildExpandPairPrograms();
  const pins = {};
  const save = async (name, value) => {
    const b = typeof value === 'string' ? Buffer.from(value)
      : ArrayBuffer.isView(value)
        ? Buffer.from(value.buffer, value.byteOffset, value.byteLength)
        : Buffer.from(JSON.stringify(value, null, 2));
    await writeFile(join(out, name), b, { flag: 'wx' });
    pins[name] = { bytes: b.length, sha256: sha(b) };
  };
  await save('frame.bin', uniforms);
  await save('records.bin', input);
  await save('expand-off.wgsl', built.expand.canonical);
  await save('expand-on.wgsl', built.expand.candidate);
  for (const [name, code] of Object.entries(built.programs)) {
    await save(`${name}.wgsl`, code);
  }
  const results = [];
  for (const field of fields) {
    const version = field[0];
    const outputs = {};
    await save(`field-v${version}.bin`, field);
    for (const [name, code] of Object.entries(built.programs)) {
      const result = await runTerrainStorageProbe(dawn, {
        source: code,
        entryPoint: 'airRootMain',
        uniforms,
        field,
        input,
        outputBytes: count * 32,
        workgroups: count,
      });
      outputs[name] = result.bytes;
      await save(`v${version}-${name}.bin`, result.bytes);
      await save(`v${version}-${name}-diagnostics.json`, {
        errors: result.errors,
        diagnostics: result.diagnostics,
      });
      assert.deepEqual(result.errors, []);
      assert.deepEqual(result.diagnostics, []);
    }
    const summary = compareRoleOutputs(
      outputs.canonical, outputs.candidate, outputs.control);
    results.push({ version, ...summary });
  }
  const report = {
    passed: true,
    mode: 'gpu',
    revision: readGitHead(process.cwd()) || null,
    mechanismRevisionPin: 'f5ecf43180a67ef97e316bb88e1a79bc56fe8dcb',
    mechanism: 'earthExpandPairCoarse on specular-expand.wgsl',
    referenceRoot: reference.root,
    referenceRevision: reference.revision,
    blobEquivalenceRevision: reference.blobEquivalenceRevision,
    threePackage: reference.threePackage,
    referenceHelpers: Object.fromEntries(
      Object.entries(reference.helpers).map(([k, v]) => [k, {
        rel: v.rel, sha256: v.sha256, bytes: v.bytes, source: v.source,
      }])),
    referenceTransitive: Object.fromEntries(
      Object.entries(reference.transitive).map(([k, v]) => [k, {
        rel: v.rel, sha256: v.sha256, bytes: v.bytes, source: v.source,
      }])),
    dawnPackageEntry: dawn,
    dawnNativePath: nativePath,
    dawnNativeX64Sha256: nativeSha256,
    deviceBackend: {
      supported: SUPPORTED_GPU_BACKEND,
      requested: backend,
      platform,
      arch,
      probeCreates: `backend=${SUPPORTED_GPU_BACKEND}`,
      nonWindowsGpuClaim: false,
    },
    loaderContract: {
      probe: 'runTerrainStorageProbe',
      import: 'import(pathToFileURL(dawn))',
      requiredExports: ['create', 'globals'],
    },
    expandHashes: built.expandHashes,
    programHashes: built.programHashes,
    results,
    pins,
    scope: 'Recorded pair packet Expand roots/trace-samples OFF vs ON; not full-frame, startup, or performance acceptance',
    microbench: 'not-run',
    microbenchNote: 'Timestamp probe only if GPU timestamp support and valid representative Expand work; distinct from Expand image/frame-time gates',
  };
  await save('report.json', report);
  console.log(JSON.stringify({ passed: true, results }));
  return report;
}

const here = fileURLToPath(import.meta.url);
const argv = process.argv.slice(2);
const isMain = process.argv[1] && resolve(process.argv[1]) === here;

if (isMain) {
  const args = parseHarnessArgs(argv);
  if (args.mode === 'cpu') {
    const out = args.out || (args.positionals[1]
      ? resolve(args.positionals[1])
      : resolve(dirname(here), '../.air-agents/earth-expand-pair-gpu-cpu'));
    const report = await prepareCpuGate({
      referenceRoot: args.referenceRoot,
      archivePath: args.archive,
      dawn: args.dawn,
      backend: args.backend || SUPPORTED_GPU_BACKEND,
      out,
    });
    console.log(JSON.stringify({
      passed: report.passed,
      mode: report.mode,
      missingInput: report.missingInput,
      expandHashes: report.expandHashes,
      referenceRevision: report.referenceRevision,
      out,
    }));
  } else if (args.mode === 'child') {
    const [dawn, v3, v4, uniforms, destination, referenceRoot, backend] =
      args.positionals.slice(1);
    await runGpuProbe({
      dawnArg: resolve(dawn),
      fieldV3Path: resolve(v3),
      fieldV4Path: resolve(v4),
      uniformPath: resolve(uniforms),
      out: resolve(destination),
      referenceRoot: resolve(referenceRoot),
      backend: backend || SUPPORTED_GPU_BACKEND,
    });
  } else if (args.mode === 'gpu') {
    assert.ok(args.referenceRoot, 'gpu requires --reference-root');
    assert.ok(args.dawn || args.positionals[1], 'gpu requires --dawn');
    const dawnArg = args.dawn || resolve(args.positionals[1]);
    const { dawn } = resolveDawnPackageEntry(dawnArg, {
      backend: args.backend || SUPPORTED_GPU_BACKEND,
    });
    const destination = args.out || (args.positionals[2]
      ? resolve(args.positionals[2])
      : resolve(dirname(here), '../.air-agents/earth-expand-pair-gpu-run'));
    const archive = resolveArchivePath(args.archive);
    const reference = resolveReferenceRoot(args.referenceRoot);
    const inputs = await authenticateRecordedInputs(archive, reference);
    const staging = join(destination, 'inputs');
    await mkdir(staging, { recursive: true });
    const v3Path = join(staging, 'field-v3.bin');
    const v4Path = join(staging, 'field-v4.bin');
    const framePath = join(staging, 'frame.bin');
    await writeFile(v3Path, inputs.fieldV3, { flag: 'wx' });
    await writeFile(v4Path, inputs.fieldV4, { flag: 'wx' });
    await writeFile(framePath, inputs.frame, { flag: 'wx' });
    await mkdir(destination, { recursive: true });
    const logs = { stdout: [], stderr: [] };
    const owner = await runOwnedProcess(
      process.execPath,
      [
        here, 'child', dawn, v3Path, v4Path, framePath,
        join(destination, 'probe'), reference.root,
        args.backend || SUPPORTED_GPU_BACKEND,
      ],
      {
        deadlineMs: DEADLINE_MS,
        onOutput(name, bytes) { logs[name].push(bytes); },
      });
    for (const [name, parts] of Object.entries(logs)) {
      await writeFile(join(destination, `${name}.log`), Buffer.concat(parts));
    }
    await writeFile(join(destination, 'owner.json'),
      JSON.stringify(owner, null, 2));
    console.log(JSON.stringify(owner));
    if (!owner.passed) process.exitCode = 1;
  } else {
    throw new Error(
      'Usage: node tools/earth-expand-pair-gpu.mjs cpu|gpu --reference-root <abs> --archive <abs> [--dawn <abs-webgpu/index.js>] --out <abs>');
  }
}
