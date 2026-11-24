import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assetId, nativeRuntimeAssets } from '../tools/native-demo-package.mjs';
import * as inventory from '../tools/native-runtime-asset-inventory.mjs';
import { portableAssetId, validateAssetInventory, stageNativeRuntimeAssets } from '../tools/native-runtime-assets-package.mjs';
import * as android from '../tools/android-assets-package.mjs';
import {
  OPTIONAL_LOD_LEVELS,
  STREAM_KEYS,
  buildLodPackageSidecar,
  buildSourceRigIdentity,
} from '../engine/character/lod-policy.mjs';
import {
  CHARACTER_LOD_ARTIFACT_REL,
  CHARACTER_LOD_RUNTIME_LEAVES,
} from '../tools/character-lod-runtime-assets.mjs';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BAKED_V5 = path.join(repoRoot, 'assets/character/baked-v5');

test('common asset staging imports neutral inventory, not Windows demo or PE policy', async () => {
  assert.equal(assetId, inventory.assetId);
  assert.equal(nativeRuntimeAssets, inventory.nativeRuntimeAssets);
  const common = await readFile(new URL('../tools/native-runtime-assets-package.mjs', import.meta.url), 'utf8');
  assert.match(common, /import \{ assetId, nativeRuntimeAssets \} from '\.\/native-runtime-asset-inventory\.mjs'/);
  assert.doesNotMatch(common, /native-demo-package|windows-pe-dependencies|windows-runtime-policy/);
  assert.match(common, /character-lod-runtime-assets/);
  assert.match(common, /characterLodPackageDir/);
  const neutral = await readFile(new URL('../tools/native-runtime-asset-inventory.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(neutral, /\bimport\b|native-demo-package|windows-pe-dependencies|windows-runtime-policy/);
});

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'air-native-assets-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const sourceRoot = path.join(parent, 'source'); await mkdir(sourceRoot);
  const character = { version: 5, mesh: { attributes: Object.fromEntries(
    ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].map(key => [key, { file: `${key}.bin` }])),
  indices: { file: 'indices.bin' } } };
  const materials = { color: 'Atlas.PNG', metallic: 'Atlas.PNG', normal: 'Normal.png', roughness: 'Rough.png' };
  const rocket = { render: { mesh: 'assets/models/rocket/mesh.json', texture: 'assets/models/rocket/atlas.png' } };
  const put = async (id, value) => { const file = path.join(sourceRoot, id);
    await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, value); };
  for (const id of nativeRuntimeAssets(character, materials, rocket)) await put(id, `data:${id}`);
  await put('assets/character/baked-v5/manifest.json', JSON.stringify(character));
  await put('engine/character/material-textures.json', JSON.stringify(materials));
  return { sourceRoot, destination: path.join(parent, 'generic'), rocket, put, parent };
}

function digest(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

async function writeLeaf(dir, leaf, bytes) {
  const abs = path.join(dir, leaf);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
}

async function buildLodPackage(t, parent = null) {
  const root = parent ?? await mkdtemp(path.join(tmpdir(), 'air-native-lod-'));
  if (!parent) t.after(() => rm(root, { recursive: true, force: true }));
  const packageDir = path.join(root, 'lod-pkg');
  await mkdir(packageDir, { recursive: true });
  const bakedManifest = JSON.parse(await readFile(path.join(BAKED_V5, 'manifest.json'), 'utf8'));
  const rig = buildSourceRigIdentity(bakedManifest);
  const sourceStreams = {};
  for (const key of STREAM_KEYS) {
    const bytes = Buffer.from(`source:${key}:native-fixture`);
    sourceStreams[key] = { bytes: bytes.length, sha256: digest(bytes) };
  }
  const levels = {};
  for (const level of OPTIONAL_LOD_LEVELS) {
    const streams = {};
    for (const key of STREAM_KEYS) {
      const payload = Buffer.from(`${level}:${key}:native-fixture-v1`);
      streams[key] = { bytes: payload.length, sha256: digest(payload) };
      await writeLeaf(packageDir, `${level}/${key}.bin`, payload);
    }
    levels[level] = {
      requestedTriangles: level === 'medium' ? 24 : 8,
      achievedTriangles: level === 'medium' ? 24 : 8,
      vertexCount: level === 'medium' ? 12 : 6,
      streams,
    };
  }
  const sidecar = buildLodPackageSidecar({ rig, sourceStreams, levels });
  await writeLeaf(packageDir, 'lod-package.json',
    Buffer.from(`${JSON.stringify(sidecar, null, 2)}\n`));
  await writeLeaf(packageDir, 'validation.json', Buffer.from('{"cookOnly":true}\n'));
  return { packageDir, sidecar };
}

function assertStrictManifestShape(manifest, expectedFileCount) {
  assert.deepEqual(Object.keys(manifest).sort(), ['files', 'schemaVersion']);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.files.length, expectedFileCount);
  for (const file of manifest.files) {
    assert.deepEqual(Object.keys(file).sort(), ['bytes', 'path', 'sha256']);
    assert.equal(typeof file.path, 'string');
    assert.equal(typeof file.bytes, 'number');
    assert.match(file.sha256, /^[0-9a-f]{64}$/);
  }
}

test('Android validators are generic exports and retain inventory limits', () => {
  assert.equal(android.portableAssetId, portableAssetId);
  assert.equal(android.validateAssetInventory, validateAssetInventory);
  for (const id of ['assets/CON.txt', 'assets/trailing.', 'assets/a?b', 'assets/../secret']) {
    assert.throws(() => portableAssetId(id));
  }
  for (const ids of [[], Array.from({ length: 2049 }, (_, i) => `assets/${i}`),
    ['assets/a', 'assets/A'], ['assets/Folder', 'assets/folder/a']]) {
    assert.throws(() => validateAssetInventory(ids));
  }
});

test('generic and Android produce identical manifests and payloads without generic APK claims', async t => {
  const setup = await fixture(t);
  await setup.put('assets/not-required-secret.txt', 'not included');
  const generic = await stageNativeRuntimeAssets(setup);
  const destination = path.join(setup.parent, 'android');
  const wrapped = await android.stageAndroidAssets({ ...setup, destination });
  assert.deepEqual(wrapped, { ...generic, apkBuilt: false });
  assert.equal(Object.hasOwn(generic, 'apkBuilt'), false);
  assert.equal(generic.publicationReady, false);
  assert.equal(generic.manifest.files.length, 16);
  assertStrictManifestShape(generic.manifest, 16);
  const manifest = await readFile(path.join(setup.destination, 'air-runtime/manifest.json'));
  assert.deepEqual(manifest, await readFile(path.join(destination, 'air-runtime/manifest.json')));
  assert.deepEqual(JSON.parse(manifest), generic.manifest);
  assert.equal(createHash('sha256').update(manifest).digest('hex'), generic.manifestSha256);
  assert.ok(generic.manifest.files.some(file => file.path.endsWith('/Atlas.PNG')));
  assert.ok(!generic.manifest.files.some(file => file.path.includes('secret')));
  assert.ok(!generic.manifest.files.some(file => file.path.includes('lod-package')));
  let total = 0;
  for (const file of generic.manifest.files) {
    const bytes = await readFile(path.join(setup.destination, 'air-runtime', file.path));
    assert.deepEqual(bytes, await readFile(path.join(destination, 'air-runtime', file.path)));
    assert.equal(bytes.length, file.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    total += bytes.length;
  }
  assert.equal(generic.bytes, total);
  await assert.rejects(stageNativeRuntimeAssets(setup), /exist/i);
});

test('default staging omits LOD when characterLodPackageDir is unset or blank', async t => {
  const setup = await fixture(t);
  const omitted = await stageNativeRuntimeAssets({ ...setup, characterLodPackageDir: null });
  const blank = await stageNativeRuntimeAssets({
    ...setup,
    destination: path.join(setup.parent, 'blank'),
    characterLodPackageDir: '   ',
  });
  assertStrictManifestShape(omitted.manifest, 16);
  assertStrictManifestShape(blank.manifest, 16);
  assert.equal(omitted.manifest.files.some(f => f.path.includes('lod-package')), false);
  assert.equal(blank.manifest.files.some(f => f.path.includes('lod-package')), false);
});

test('explicit valid LOD appends exactly 13 schemaVersion-1 entries for generic and Android', async t => {
  const setup = await fixture(t);
  const { packageDir } = await buildLodPackage(t, setup.parent);
  const generic = await stageNativeRuntimeAssets({
    ...setup,
    characterLodPackageDir: packageDir,
  });
  const destination = path.join(setup.parent, 'android-lod');
  const wrapped = await android.stageAndroidAssets({
    ...setup,
    destination,
    characterLodPackageDir: packageDir,
  });
  assert.deepEqual(wrapped, { ...generic, apkBuilt: false });
  assertStrictManifestShape(generic.manifest, 29);
  assert.equal(CHARACTER_LOD_RUNTIME_LEAVES.length, 13);
  const lodFiles = generic.manifest.files.filter(f => f.path.startsWith(`${CHARACTER_LOD_ARTIFACT_REL}/`));
  assert.equal(lodFiles.length, 13);
  for (const leaf of CHARACTER_LOD_RUNTIME_LEAVES) {
    const id = `${CHARACTER_LOD_ARTIFACT_REL}/${leaf}`;
    const entry = generic.manifest.files.find(f => f.path === id);
    assert.ok(entry, id);
    const bytes = await readFile(path.join(setup.destination, 'air-runtime', id));
    assert.equal(bytes.length, entry.bytes);
    assert.equal(digest(bytes), entry.sha256);
    assert.deepEqual(bytes, await readFile(path.join(destination, 'air-runtime', id)));
  }
  await assert.rejects(
    () => readFile(path.join(setup.destination, 'air-runtime', CHARACTER_LOD_ARTIFACT_REL, 'validation.json')),
    /ENOENT/,
  );
  const names = new Set(generic.manifest.files.map(f => f.path.toLowerCase()));
  assert.equal(names.size, generic.manifest.files.length);
});

test('absent or corrupt explicit LOD rejects before destination creation', async t => {
  const setup = await fixture(t);
  const { packageDir } = await buildLodPackage(t, setup.parent);

  await assert.rejects(
    () => stageNativeRuntimeAssets({
      ...setup,
      characterLodPackageDir: path.join(setup.parent, 'missing-lod'),
    }),
    /Corrupt optional character LOD package|package-root-missing/,
  );
  await assert.rejects(readFile(setup.destination), /ENOENT/);

  const corruptPkg = path.join(setup.parent, 'corrupt-lod');
  await mkdir(corruptPkg, { recursive: true });
  for (const leaf of CHARACTER_LOD_RUNTIME_LEAVES) {
    await writeLeaf(corruptPkg, leaf, await readFile(path.join(packageDir, leaf)));
  }
  const tampered = Buffer.from(await readFile(path.join(corruptPkg, 'medium/indices.bin')));
  tampered[0] ^= 0xff;
  await writeFile(path.join(corruptPkg, 'medium/indices.bin'), tampered);

  const corruptDest = path.join(setup.parent, 'corrupt-out');
  await assert.rejects(
    () => stageNativeRuntimeAssets({
      ...setup,
      destination: corruptDest,
      characterLodPackageDir: corruptPkg,
    }),
    /Corrupt optional character LOD package/,
  );
  await assert.rejects(readFile(corruptDest), /ENOENT/);
  await assert.rejects(
    () => readFile(path.join(corruptDest, 'air-runtime', CHARACTER_LOD_ARTIFACT_REL, 'lod-package.json')),
    /ENOENT/,
  );
});

test('generic missing or escaping assets fail before destination creation', async t => {
  const setup = await fixture(t);
  setup.rocket.render.mesh = 'assets/../secret';
  await assert.rejects(stageNativeRuntimeAssets(setup), /identifier/);
  setup.rocket.render.mesh = 'assets/models/rocket/mesh.json';
  await rm(path.join(setup.sourceRoot, 'assets/lab/wall_plaster.jpg'));
  await assert.rejects(stageNativeRuntimeAssets(setup), /ENOENT/);
  await assert.rejects(readFile(setup.destination), /ENOENT/);
});

test('generic rejects symlinked asset directories before destination creation', async t => {
  const setup = await fixture(t);
  const directory = path.join(setup.sourceRoot, 'assets/lab');
  const outside = path.join(setup.parent, 'outside');
  await mkdir(outside);
  await rm(directory, { recursive: true });
  await symlink(outside, directory, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(stageNativeRuntimeAssets(setup), /regular asset path/);
  await assert.rejects(readFile(setup.destination), /ENOENT/);
});
