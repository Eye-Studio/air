import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { nativeRuntimeAssets } from '../tools/native-demo-package.mjs';
import { portableAssetId, validateAssetInventory, stageAndroidAssets } from '../tools/android-assets-package.mjs';

test('portable IDs reject reserved devices, aliases and control characters', () => {
  for (const id of ['assets/con', 'assets/NUL.bin', 'assets/Lpt9.PNG', 'assets/com1/data',
    'assets/trailing.', 'assets/trailing ', 'assets/a\nb', 'assets/a?b', 'assets/a*b',
    'assets/CON .txt', 'assets/a\u0085b', 'assets/../secret']) {
    assert.throws(() => portableAssetId(id));
  }
  assert.equal(portableAssetId('assets/a b/Normal.PNG'), 'assets/a b/Normal.PNG');
});

test('inventory rejects case aliases and case-folded file/directory conflicts', () => {
  assert.throws(() => validateAssetInventory(['assets/a.PNG', 'assets/A.png']), /ambiguous/);
  assert.throws(() => validateAssetInventory(['assets/Folder', 'assets/folder/a']), /conflict/);
  assert.throws(() => validateAssetInventory([]), /inventory/);
  assert.doesNotThrow(() => validateAssetInventory(['assets/Folder/a', 'assets/folder/b']));
});

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'air-android-assets-'));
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
  return { sourceRoot, destination: path.join(parent, 'new-output'), rocket, put };
}

test('APK inputs preserve native allowlist, exact case, bytes and SHA without claiming APK readiness', async t => {
  const setup = await fixture(t);
  await setup.put('assets/not-required-secret.txt', 'not included');
  const result = await stageAndroidAssets(setup);
  assert.equal(result.manifest.files.length, 16);
  assert.equal(result.publicationReady, false); assert.equal(result.apkBuilt, false);
  const payload = path.join(setup.destination, 'air-runtime');
  const bytes = await readFile(path.join(payload, 'manifest.json'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), result.manifestSha256);
  assert.deepEqual(JSON.parse(bytes), result.manifest);
  assert.ok(result.manifest.files.some(file => file.path.endsWith('/Atlas.PNG')));
  assert.ok(!result.manifest.files.some(file => file.path.includes('secret')));
  for (const file of result.manifest.files) {
    const copy = await readFile(path.join(payload, file.path));
    assert.equal(copy.length, file.bytes);
    assert.equal(createHash('sha256').update(copy).digest('hex'), file.sha256);
  }
  await assert.rejects(stageAndroidAssets(setup), /exist/i);
});

test('missing asset fails before output publication', async t => {
  const setup = await fixture(t);
  await rm(path.join(setup.sourceRoot, 'assets/lab/wall_plaster.jpg'));
  await assert.rejects(stageAndroidAssets(setup), /ENOENT/);
  await assert.rejects(readFile(path.join(setup.destination, 'air-runtime/manifest.json')), /ENOENT/);
});

test('escaping authored ID fails before creating an output', async t => {
  const setup = await fixture(t); setup.rocket.render.mesh = 'assets/../secret';
  await assert.rejects(stageAndroidAssets(setup), /identifier/);
  await assert.rejects(readFile(path.join(setup.destination, 'air-runtime/manifest.json')), /ENOENT/);
});
