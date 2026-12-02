import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  absolutePathsOverlap,
  assertBmngTilesLodStagingPathsDisjoint,
  assetId,
  BMNG_TILES_LOD_PACKAGE_REL,
  nativeRuntimeAssets,
  nativeReleaseArtifact,
  assertWindowsX64,
  assertWindowsX64Dll,
  DXC_COMPILER_DLL,
  DXC_VALIDATOR_DLL,
  assertDxcStagingPathsDisjoint,
  packageMemberPath,
  parseNativeDemoCli,
  stageBmngTilesLodPack,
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
  assert.equal(files.length, 16);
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

test('bmng tiles-lod package rel pins indexed pyramid layout', () => {
  assert.equal(BMNG_TILES_LOD_PACKAGE_REL, 'assets/world/imagery/nasa-bmng-august/tiles-lod');
  assert.equal(packageMemberPath('manifest.json'), `${BMNG_TILES_LOD_PACKAGE_REL}/manifest.json`);
  assert.equal(packageMemberPath('7/0/0.jpg'), `${BMNG_TILES_LOD_PACKAGE_REL}/7/0/0.jpg`);
});

test('bmng tiles-lod CLI rejects relative, duplicate and missing flag values before resolve', () => {
  const abs = path.resolve('C:/tiles-lod');
  const base = ['node', 'tools/native-demo-package.mjs', 'cargo.jsonl', 'C:/out'];
  assert.throws(
    () => parseNativeDemoCli([...base, '--bmng-tiles-lod', 'relative/tiles-lod']),
    /absolute/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--bmng-tiles-lod']),
    /Missing value for --bmng-tiles-lod/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--bmng-tiles-lod', abs, '--bmng-tiles-lod', abs]),
    /Duplicate --bmng-tiles-lod/,
  );
  const cli = parseNativeDemoCli([...base, '--bmng-tiles-lod', abs]);
  assert.equal(cli.bmngTilesLodDir, path.resolve(abs));
});

test('bmng tiles-lod staging matches verifyBmngPyramidPack JPEG totals with metadata present', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'bmng-demo-pack-'));
  t.after(async () => rm(root, { recursive: true, force: true }));
  const packDir = path.join(root, 'pack');
  const destination = path.join(root, 'out');
  await mkdir(path.join(packDir, 'levels'), { recursive: true });
  await mkdir(path.join(packDir, 'columns/1'), { recursive: true });
  await mkdir(path.join(packDir, '1/0'), { recursive: true });
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0x00]);
  await writeFile(path.join(packDir, '1/0/0.jpg'), jpeg);
  await writeFile(path.join(packDir, 'manifest.json'), '{"version":3}\n');
  await writeFile(path.join(packDir, 'base-manifest.json'), '{}\n');
  await writeFile(path.join(packDir, 'levels/1.json'), '{}\n');
  await writeFile(path.join(packDir, 'columns/1/0.json'), '{}\n');
  const packRoot = await realpath(packDir);
  const verified = {
    files: 1,
    totalBytes: jpeg.length,
    bytes: 12,
    sha256: 'b'.repeat(64),
  };
  const staged = await stageBmngTilesLodPack({
    packSourceDir: packRoot,
    destination,
    admitted: { packSourceDir: packRoot, verified },
  });
  assert.equal(staged.jpegFiles, verified.files);
  assert.equal(staged.jpegBytes, verified.totalBytes);
  assert.equal(staged.pyramidJpegFiles, verified.files);
  assert.equal(staged.pyramidJpegBytes, verified.totalBytes);
  assert.ok(staged.files > staged.jpegFiles);
  assert.ok(staged.totalBytes > staged.jpegBytes);
  assert.ok(!('packSourceDir' in staged));
});

test('bmng tiles-lod staging rejects overlapping absolute paths', () => {
  const root = path.resolve('C:/pack/a');
  assert.ok(absolutePathsOverlap(root, path.join(root, 'nested')));
  assert.ok(!absolutePathsOverlap('C:/pack/a', 'C:/pack/b'));
  assert.throws(() => assertBmngTilesLodStagingPathsDisjoint({
    packSourceDir: root,
    destination: path.join(root, 'out'),
  }), /overlap/);
  assert.throws(() => assertBmngTilesLodStagingPathsDisjoint({
    packSourceDir: 'pack',
    destination: 'C:/out',
  }), /absolute/);
});

test('dxc runtime CLI rejects relative, duplicate and missing flag values before resolve', () => {
  const abs = path.resolve('C:/dxc-redist');
  const base = ['node', 'tools/native-demo-package.mjs', 'cargo.jsonl', 'C:/out'];
  assert.throws(
    () => parseNativeDemoCli([...base, '--dxc-runtime-dir', 'relative/dxc']),
    /absolute/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--dxc-runtime-dir']),
    /Missing value for --dxc-runtime-dir/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--dxc-runtime-dir', abs, '--dxc-runtime-dir', abs]),
    /Duplicate --dxc-runtime-dir/,
  );
  const cli = parseNativeDemoCli([...base, '--dxc-runtime-dir', abs]);
  assert.equal(cli.dxcRuntimeDir, path.resolve(abs));
});

test('dxc runtime names match native dxc_discovery pair contract', () => {
  assert.equal(DXC_COMPILER_DLL, 'dxcompiler.dll');
  assert.equal(DXC_VALIDATOR_DLL, 'dxil.dll');
});

test('Windows x64 DLL PE gate rejects executables, wrong machine, and missing DLL flag', () => {
  const pe = 0x80;
  const dll = Buffer.alloc(0x500);
  dll.writeUInt16LE(0x5a4d, 0);
  dll.writeUInt32LE(pe, 0x3c);
  dll.writeUInt32LE(0x4550, pe);
  dll.writeUInt16LE(0x8664, pe + 4);
  dll.writeUInt16LE(0x2000, pe + 22);
  dll.writeUInt16LE(0x20b, pe + 24);
  assert.doesNotThrow(() => assertWindowsX64Dll(dll));
  assert.throws(() => assertWindowsX64Dll(Buffer.alloc(0)));
  const exe = Buffer.from(dll);
  exe.writeUInt16LE(0, pe + 22);
  assert.throws(() => assertWindowsX64Dll(exe), /IMAGE_FILE_DLL/);
  const x86 = Buffer.from(dll);
  x86.writeUInt16LE(0x14c, pe + 4);
  assert.throws(() => assertWindowsX64Dll(x86), /x64/);
});

test('dxc runtime staging rejects overlapping absolute paths', () => {
  const root = path.resolve('C:/dxc/pair');
  assert.throws(() => assertDxcStagingPathsDisjoint({
    dxcRuntimeDir: root,
    destination: path.join(root, 'out'),
  }), /overlap/);
  assert.throws(() => assertDxcStagingPathsDisjoint({
    dxcRuntimeDir: 'pair',
    destination: 'C:/out',
  }), /absolute/);
});

test('Windows package rejects non-PE, truncated, non-x64 and non-PE32+ artifacts', () => {
  const bytes = Buffer.alloc(160);
  bytes.writeUInt16LE(0x5a4d, 0); bytes.writeUInt32LE(80, 0x3c);
  bytes.writeUInt32LE(0x4550, 80); bytes.writeUInt16LE(0x8664, 84); bytes.writeUInt16LE(0x20b, 104);
  assert.doesNotThrow(() => assertWindowsX64(bytes));
  assert.throws(() => assertWindowsX64(Buffer.alloc(0)));
  for (const mutate of [b => b.writeUInt32LE(999999, 0x3c), b => b.writeUInt32LE(0, 80),
    b => b.writeUInt16LE(0xaa64, 84), b => b.writeUInt16LE(0x10b, 104)]) {
    const invalid = Buffer.from(bytes); mutate(invalid);
    assert.throws(() => assertWindowsX64(invalid));
  }
});
