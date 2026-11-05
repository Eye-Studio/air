import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { assetId, nativeRuntimeAssets } from '../tools/native-demo-package.mjs';
import * as inventory from '../tools/native-runtime-asset-inventory.mjs';
import { portableAssetId, validateAssetInventory, stageNativeRuntimeAssets } from '../tools/native-runtime-assets-package.mjs';
import * as android from '../tools/android-assets-package.mjs';

test('common asset staging imports neutral inventory, not Windows demo or PE policy', async () => {
  assert.equal(assetId, inventory.assetId);
  assert.equal(nativeRuntimeAssets, inventory.nativeRuntimeAssets);
  const common = await readFile(new URL('../tools/native-runtime-assets-package.mjs', import.meta.url), 'utf8');
  assert.match(common, /import \{ assetId, nativeRuntimeAssets \} from '\.\/native-runtime-asset-inventory\.mjs'/);
  assert.doesNotMatch(common, /native-demo-package|windows-pe-dependencies|windows-runtime-policy/);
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
  const manifest = await readFile(path.join(setup.destination, 'air-runtime/manifest.json'));
  assert.deepEqual(manifest, await readFile(path.join(destination, 'air-runtime/manifest.json')));
  assert.deepEqual(JSON.parse(manifest), generic.manifest);
  assert.equal(createHash('sha256').update(manifest).digest('hex'), generic.manifestSha256);
  assert.ok(generic.manifest.files.some(file => file.path.endsWith('/Atlas.PNG')));
  assert.ok(!generic.manifest.files.some(file => file.path.includes('secret')));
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
