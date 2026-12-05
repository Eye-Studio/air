import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assetId,
  nativeRuntimeAssets,
  nativeReleaseArtifact,
  assertWindowsX64,
  assertWindowsX64Dll,
  OFFLINE_DXC_PAIR_ALLOWLIST,
} from '../tools/native-demo-package.mjs';

function sources() {
  return [{ version: 5, mesh: { attributes: Object.fromEntries(
    ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'].map(key => [key, { file: key + '.bin' }])),
    indices: { file: 'indices.bin' } } },
  { color: 'shared.PNG', metallic: 'shared.PNG', normal: 'Normal.png', roughness: 'Rough.png' },
  { render: { mesh: 'assets/models/rocket/mesh.json', texture: 'assets/models/rocket/atlas.png' } }];
}

test('package closure follows only actual cooked buffers and authored materials, preserving case', () => {
  const args = sources();
  args[0].unrelated = { uri: '../../secret.txt' };
  const files = nativeRuntimeAssets(...args);
  assert.equal(files.length, 21);
  assert.deepEqual(files.filter(file => file.startsWith('assets/world/imagery/')), [
    'assets/world/imagery/nasa-blue-marble/7/127/47.jpg',
    'assets/world/imagery/nasa-blue-marble/7/127/48.jpg',
    'assets/world/imagery/nasa-blue-marble/7/128/47.jpg',
    'assets/world/imagery/nasa-blue-marble/7/128/48.jpg',
    'assets/world/imagery/nasa-blue-marble/manifest.json',
  ]);
  assert.deepEqual(files, [...new Set(files)].sort());
  assert.ok(files.includes('assets/character/textures/Normal.png'));
  assert.ok(!files.some(file => /reference-poses|Color.png|secret|fbx/i.test(file)));
  assert.ok(files.includes('assets/character/baked-v5/skinWeight.bin'));
});

test('package asset IDs reject absolute, escaping and ambiguous paths', () => {
  for (const value of ['', null, 'x', '/assets/x', 'assets/../x', 'assets//x', 'assets/./x',
    'assets/x\\y', 'assets/C:x', 'assets/\0x']) assert.throws(() => assetId(value));
  assert.equal(assetId('assets/a b/c.PNG'), 'assets/a b/c.PNG');
  for (const key of ['color', 'normal', 'metallic', 'roughness']) {
    const args = sources(); args[1][key] = '../secret';
    assert.throws(() => nativeRuntimeAssets(...args));
  }
  const args = sources(); args[0].mesh.attributes.position.file = '../position.bin';
  assert.throws(() => nativeRuntimeAssets(...args));
  args[0].version = 4;
  assert.throws(() => nativeRuntimeAssets(...args));
});

function cargo() {
  return [
    { reason: 'build-script-executed', package_id: 'game', out_dir: '/generated' },
    { reason: 'compiler-artifact', package_id: 'game', manifest_path: '/project/native/Cargo.toml',
      target: { name: 'gl-native', kind: ['bin'] }, executable: '/target/game.exe', features: ['native-jolt'],
      profile: { opt_level: '3', debug_assertions: false, test: false } },
    { reason: 'build-finished', success: true },
  ];
}

test('package selects actual release Cargo game artifact and matching generated data', () => {
  const result = nativeReleaseArtifact(cargo(), '/project/native/Cargo.toml');
  assert.equal(result.artifact.executable, '/target/game.exe');
  assert.equal(result.generated.out_dir, '/generated');
});

test('incomplete, foreign, debug, no-Jolt and ambiguous Cargo reports fail closed', () => {
  for (const mutate of [
    rows => rows.pop(), rows => { rows[2].success = false; },
    rows => { rows[1].manifest_path = '/other/native/Cargo.toml'; },
    rows => { rows[1].profile.debug_assertions = true; },
    rows => { rows[1].profile.opt_level = '0'; },
    rows => { rows[1].profile.test = true; },
    rows => { rows[1].features = []; }, rows => rows.push({ ...rows[1] }),
    rows => { rows[0].package_id = 'another'; },
  ]) {
    const rows = cargo(); mutate(rows);
    assert.throws(() => nativeReleaseArtifact(rows, '/project/native/Cargo.toml'));
  }
});

function pe32PlusX64Base() {
  const bytes = Buffer.alloc(160);
  bytes.writeUInt16LE(0x5a4d, 0); bytes.writeUInt32LE(80, 0x3c);
  bytes.writeUInt32LE(0x4550, 80); bytes.writeUInt16LE(0x8664, 84); bytes.writeUInt16LE(0x20b, 104);
  return bytes;
}

test('Windows package rejects non-PE, truncated, non-x64 and non-PE32+ artifacts', () => {
  const bytes = pe32PlusX64Base();
  assert.doesNotThrow(() => assertWindowsX64(bytes));
  assert.throws(() => assertWindowsX64(Buffer.alloc(0)));
  for (const mutate of [b => b.writeUInt32LE(999999, 0x3c), b => b.writeUInt32LE(0, 80),
    b => b.writeUInt16LE(0xaa64, 84), b => b.writeUInt16LE(0x10b, 104)]) {
    const invalid = Buffer.from(bytes); mutate(invalid);
    assert.throws(() => assertWindowsX64(invalid));
  }
});

test('offline DXC pair allowlist names both compiler DLLs and rejects non-DLL PE metadata', () => {
  assert.deepEqual(OFFLINE_DXC_PAIR_ALLOWLIST, ['dxcompiler.dll', 'dxil.dll']);
  const dll = pe32PlusX64Base();
  dll.writeUInt16LE(dll.readUInt16LE(102) | 0x2000, 102);
  assert.doesNotThrow(() => assertWindowsX64Dll(dll));
  const exe = pe32PlusX64Base();
  assert.throws(() => assertWindowsX64Dll(exe), /DLL image characteristic/);
  const x86 = pe32PlusX64Base();
  x86.writeUInt16LE(0x14c, 84);
  x86.writeUInt16LE(x86.readUInt16LE(102) | 0x2000, 102);
  assert.throws(() => assertWindowsX64Dll(x86), /x64 PE32\+ DLL/);
});
