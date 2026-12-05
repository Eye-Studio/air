import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { stageNativeDemo } from '../tools/native-demo-package.mjs';
import {
  ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE,
  ORBIT_WORLD_TEXTURE_PACKAGE_REL,
  ORBIT_WORLD_TEXTURE_PINNED_REL,
  pixelSha256,
} from '../tools/helpers/orbit-world-texture-derivative-package.mjs';
import { ORBIT_WORLD_TEXTURE_SOURCES } from '../tools/helpers/orbit-world-texture-prebake-contract.mjs';
import { WEB_RUNTIME_FILES } from '../tools/web-runtime-inputs.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const notices = [
  'assets/README.md', 'assets/models/rocket/README.md',
  'assets/ui/ground/oswald-license.txt', 'assets/ui/ground/inter-license.txt',
];
const assets = [
  'assets/earth_bmng_august_16384.jpg', 'assets/earth_black_marble_8192.jpg',
  'assets/world/imagery/nasa-blue-marble/manifest.json',
  'assets/world/imagery/nasa-blue-marble/7/127/47.jpg',
  'assets/world/imagery/nasa-blue-marble/7/127/48.jpg',
  'assets/world/imagery/nasa-blue-marble/7/128/47.jpg',
  'assets/world/imagery/nasa-blue-marble/7/128/48.jpg',
  'assets/lab/floor_smoked_oak.png', 'assets/lab/wall_plaster.jpg',
  'assets/character/baked-v5/manifest.json',
  ...['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices']
    .map(name => `assets/character/baked-v5/${name}.bin`),
  'assets/character/textures/Shared.PNG', 'assets/character/textures/Normal.png',
  'assets/character/textures/Rough.png',
  'assets/models/rocket/mesh.json', 'assets/models/rocket/atlas.png',
];

function markDllCharacteristic(bytes) {
  const pe = bytes.readUInt32LE(0x3c);
  bytes.writeUInt16LE(bytes.readUInt16LE(pe + 22) | 0x2000, pe + 22);
  return bytes;
}

function windowsDll(tag = 'synthetic-dxc') {
  return markDllCharacteristic(Buffer.concat([windowsExecutable(), Buffer.from(tag)]));
}

// Metadata-only PE32+ fixture: one raw-backed section and terminated import tables.
function windowsExecutable(normalName = 'KERNEL32.dll', delayName = 'USER32.DLL') {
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
  bytes.writeUInt32LE(rva(raw), directory(1));
  bytes.writeUInt32LE(40, directory(1) + 4);
  bytes.writeUInt32LE(rva(raw + 0x800), raw);
  bytes.writeUInt32LE(rva(raw + 0x200), raw + 12);
  bytes.write(normalName + '\0', raw + 0x200, 'ascii');
  bytes.writeUInt32LE(rva(raw + 0x100), directory(13));
  bytes.writeUInt32LE(64, directory(13) + 4);
  bytes.writeUInt32LE(1, raw + 0x100);
  bytes.writeUInt32LE(rva(raw + 0x400), raw + 0x104);
  bytes.write(delayName + '\0', raw + 0x400, 'ascii');
  return bytes;
}

async function fixture(t) {
  const temporaryRoot = await realpath(os.tmpdir());
  const directory = await realpath(await mkdtemp(path.join(temporaryRoot, 'air-demo-staging-')));
  t.after(async () => {
    const relative = path.relative(temporaryRoot, directory);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    assert.ok(path.basename(directory).startsWith('air-demo-staging-'));
    await rm(directory, { recursive: true, force: true });
  });
  const sourceRoot = path.join(directory, 'source');
  const generated = path.join(directory, 'generated');
  const executable = path.join(directory, 'build', 'game.exe');
  const cargoReport = path.join(directory, 'cargo.jsonl');
  const destination = path.join(directory, 'package');
  async function put(file, bytes) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  for (const file of [...assets, ...notices]) {
    await put(path.join(sourceRoot, file), `fixture:${file}\n`);
  }
  const character = {
    version: 5,
    mesh: {
      attributes: Object.fromEntries(['position', 'normal', 'uv', 'skinIndex', 'skinWeight']
        .map(name => [name, { file: `${name}.bin` }])),
      indices: { file: 'indices.bin' },
    },
    unrelated: { uri: 'assets/character/reference-poses/unused.bin' },
  };
  await put(path.join(sourceRoot, 'assets/character/baked-v5/manifest.json'), JSON.stringify(character));
  await put(path.join(sourceRoot, 'engine/character/material-textures.json'), JSON.stringify({
    color: 'Shared.PNG', metallic: 'Shared.PNG', normal: 'Normal.png', roughness: 'Rough.png',
  }));
  await put(path.join(generated, 'rocket-mission.json'), JSON.stringify({
    render: { mesh: 'assets/models/rocket/mesh.json', texture: 'assets/models/rocket/atlas.png' },
  }));
  await put(path.join(sourceRoot, 'assets/character/reference-poses/unused.bin'), 'not runtime data');
  await put(path.join(sourceRoot, 'native/Cargo.toml'), '[package]\nname = "fixture"\nversion = "0.0.0"\n');
  await put(executable, windowsExecutable());
  await seedPinnedOrbitDerivatives(sourceRoot);
  const messages = [
    { reason: 'build-script-executed', package_id: 'fixture-game', out_dir: generated },
    { reason: 'compiler-artifact', package_id: 'fixture-game',
      manifest_path: path.join(sourceRoot, 'native/Cargo.toml'),
      target: { name: 'gl-native', kind: ['bin'] }, executable,
      features: ['native-jolt'], profile: { opt_level: '3', debug_assertions: false, test: false } },
    { reason: 'build-finished', success: true },
  ];
  const writeReport = async rows => writeFile(cargoReport, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  await writeReport(messages);
  const git = args => execFileSync('git', args, { cwd: sourceRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '--quiet']);
  git(['add', 'native/Cargo.toml']);
  git(['-c', 'user.name=Staging Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + path.join(directory, 'no-hooks'),
    'commit', '--quiet', '-m', 'fixture']);
  return { directory, sourceRoot, executable, cargoReport, destination, messages, writeReport, git };
}

async function filesUnder(directory, prefix = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) files.push(...await filesUnder(path.join(directory, entry.name), relative + '/'));
    else files.push(relative);
  }
  return files.sort();
}

async function assertAbsent(destination) {
  await assert.rejects(lstat(destination), { code: 'ENOENT' });
}

test('stages the exact authored closure with persisted hashes and non-publication manifest', async t => {
  const f = await fixture(t);
  const manifest = await stageNativeDemo({ ...f, orbitJpegOnly: true });
  assert.deepEqual(JSON.parse(await readFile(path.join(f.destination, 'package-manifest.json'), 'utf8')), manifest);
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.kind, 'ground-windows-demo-staging');
  assert.equal(manifest.publicationReady, false);
  assert.equal(manifest.stagingRevision, f.git(['rev-parse', 'HEAD']));
  assert.equal(manifest.sourceDirty, false);
  assert.equal(manifest.cargoReportSha256, sha256(await readFile(f.cargoReport)));
  assert.match(manifest.sourceIdentity, /not embedded binary source attestation/);
  assert.deepEqual(manifest.artifact, {
    target: 'gl-native', features: ['native-jolt'], profile: f.messages[1].profile,
  });
  assert.ok(manifest.openGates.includes('Clean-machine install and sustained performance'));
  assert.equal(manifest.dependencyAudit.publicationReady, false);
  assert.equal(manifest.dependencyAudit.dynamicLoadsInspected, false);
  assert.equal(manifest.dependencyAudit.staticVcImportsAbsent, true);
  assert.deepEqual(manifest.dependencyAudit.normalImports, ['KERNEL32.dll']);
  assert.deepEqual(manifest.dependencyAudit.delayImports, ['USER32.DLL']);
  assert.deepEqual(manifest.dependencyAudit.systemContractNames, ['kernel32.dll', 'user32.dll']);
  assert.deepEqual(manifest.dependencyAudit.vcRuntimeNames, []);
  assert.deepEqual(manifest.dependencyAudit.unclassifiedNames, []);
  assert.equal(manifest.orbitWorldTextureDerivatives, null);
  const expected = [
    { path: 'GROUND.exe', source: f.executable, kind: 'executable' },
    ...assets.map(id => ({ path: id, source: path.join(f.sourceRoot, id), kind: 'asset' })),
    ...notices.map(id => ({ path: 'notices/' + id, source: path.join(f.sourceRoot, id), kind: 'existing-provenance' })),
  ];
  assert.deepEqual(manifest.entries.map(entry => entry.path).sort(), expected.map(entry => entry.path).sort());
  assert.deepEqual(await filesUnder(f.destination), [...expected.map(entry => entry.path), 'package-manifest.json'].sort());
  for (const entry of expected) {
    const source = await readFile(entry.source);
    const staged = await readFile(path.join(f.destination, entry.path));
    assert.deepEqual(staged, source, entry.path);
    assert.deepEqual(manifest.entries.find(item => item.path === entry.path), {
      path: entry.path, kind: entry.kind, bytes: source.length, sha256: sha256(source),
    });
  }
});

test('refuses an existing destination without overwriting or merging files', async t => {
  const f = await fixture(t);
  await mkdir(f.destination);
  await writeFile(path.join(f.destination, 'GROUND.exe'), 'existing executable');
  await writeFile(path.join(f.destination, 'package-manifest.json'), 'existing manifest');
  await assert.rejects(stageNativeDemo(f), { code: 'EEXIST' });
  assert.deepEqual(await filesUnder(f.destination), ['GROUND.exe', 'package-manifest.json']);
  assert.equal(await readFile(path.join(f.destination, 'GROUND.exe'), 'utf8'), 'existing executable');
  assert.equal(await readFile(path.join(f.destination, 'package-manifest.json'), 'utf8'), 'existing manifest');
});

test('rejects malformed PE bytes and invalid section metadata before creating output', async t => {
  const f = await fixture(t);
  const invalidSection = windowsExecutable();
  invalidSection.writeUInt32LE(0xffff, 0x80 + 24 + 240 + 16);
  for (const bytes of [Buffer.from('not a PE'), invalidSection]) {
    await writeFile(f.executable, bytes);
    await assert.rejects(stageNativeDemo(f), /(?:Expected Windows|Invalid Windows PE)/);
    await assertAbsent(f.destination);
  }
});

test('rejects incomplete, failed, foreign and non-release Cargo reports without output', async t => {
  const f = await fixture(t);
  for (const mutate of [
    rows => rows.pop(),
    rows => { rows[2].success = false; },
    rows => { rows[1].manifest_path = path.join(f.directory, 'foreign', 'Cargo.toml'); },
    rows => { rows[1].profile.debug_assertions = true; },
    rows => { rows[1].features = []; },
    rows => { rows[0].package_id = 'foreign-package'; },
  ]) {
    const rows = structuredClone(f.messages);
    mutate(rows);
    await f.writeReport(rows);
    await assert.rejects(stageNativeDemo(f), /(?:Cargo report|another checkout|optimized release|matching generated)/);
    await assertAbsent(f.destination);
  }
  await writeFile(f.cargoReport, '{malformed JSON}\n');
  await assert.rejects(stageNativeDemo(f), SyntaxError);
  await assertAbsent(f.destination);
});

async function writeOrbitDerivativeExport(exportDir, sourceRoot, { width = 2, height = 2, pixel = 40 } = {}) {
  await mkdir(exportDir, { recursive: true });
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const textures = [];
  for (const [slot, sourceRel] of Object.entries(ORBIT_WORLD_TEXTURE_SOURCES)) {
    const sourcePath = path.join(sourceRoot, sourceRel);
    const sourceBody = await readFile(sourcePath);
    const png = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) png.data[i * 4 + c] = pixel;
      png.data[i * 4 + 3] = 255;
    }
    const pngFile = `${slot}.prebaked.png`;
    const pngBytes = PNG.sync.write(png);
    await writeFile(path.join(exportDir, pngFile), pngBytes);
    textures.push({
      slot,
      source: sourceRel,
      sourceBytes: sourceBody.length,
      sourceSha256: digest(sourceBody),
      cap: 4096,
      width,
      height,
      pixelSha256: pixelSha256(width, height, png.data),
      rgbaBytes: png.data.length,
      rgbaFile: `${slot}.rgba.bin`,
      pngFile,
      rgbaSha256: digest(Buffer.alloc(png.data.length)),
      pngSha256: digest(pngBytes),
      timingMs: { jpegDecodeResizeRgba: 1, pngWrite: 1, pngDecodeRgba: 1 },
    });
  }
  await writeFile(path.join(exportDir, 'manifest.json'), JSON.stringify({
    schema: 1,
    purpose: ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE,
    defaultIntegration: false,
    noJpegReencode: true,
    textures,
  }, null, 2) + '\n');
  return exportDir;
}

async function seedPinnedOrbitDerivatives(sourceRoot) {
  return writeOrbitDerivativeExport(path.join(sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL), sourceRoot);
}

async function orbitDerivativeExport(directory, sourceRoot) {
  return writeOrbitDerivativeExport(path.join(directory, 'orbit-derivatives-export'), sourceRoot, {
    width: 2,
    height: 2,
    pixel: 40,
  });
}

test('default staging copies verified pinned png-only derivatives into package assets subdir', async t => {
  const f = await fixture(t);
  const manifest = await stageNativeDemo(f);
  assert.ok(manifest.orbitWorldTextureDerivatives);
  assert.equal(manifest.orbitWorldTextureDerivatives.delivery, 'png-only');
  const derivativePaths = manifest.entries
    .filter(entry => entry.kind === 'orbit-world-texture-derivative')
    .map(entry => entry.path)
    .sort();
  assert.deepEqual(derivativePaths, [
    `${ORBIT_WORLD_TEXTURE_PACKAGE_REL}/ground.prebaked.png`,
    `${ORBIT_WORLD_TEXTURE_PACKAGE_REL}/manifest.json`,
    `${ORBIT_WORLD_TEXTURE_PACKAGE_REL}/night.prebaked.png`,
  ]);
  assert.ok(!WEB_RUNTIME_FILES.includes(ORBIT_WORLD_TEXTURE_PACKAGE_REL));
  assert.ok(ORBIT_WORLD_TEXTURE_PINNED_REL.startsWith('native/release-assets/'));
  assert.ok(!WEB_RUNTIME_FILES.some(file => file.startsWith(ORBIT_WORLD_TEXTURE_PINNED_REL)));
});

test('explicit orbit-derivatives-dir override still stages png-only pins', async t => {
  const f = await fixture(t);
  const exportDir = await orbitDerivativeExport(f.directory, f.sourceRoot);
  const manifest = await stageNativeDemo({
    ...f,
    destination: path.join(f.directory, 'package-override'),
    orbitDerivativesDir: exportDir,
  });
  assert.equal(manifest.orbitWorldTextureDerivatives.exportDir, await realpath(exportDir));
  assert.equal(manifest.orbitWorldTextureDerivatives.delivery, 'png-only');
});

test('orbit jpeg-only omits derivatives; missing pins fail closed without jpeg-only', async t => {
  const f = await fixture(t);
  const jpegOnly = await stageNativeDemo({
    ...f,
    destination: path.join(f.directory, 'package-jpeg-only'),
    orbitJpegOnly: true,
  });
  assert.equal(jpegOnly.orbitWorldTextureDerivatives, null);
  assert.equal(
    jpegOnly.entries.filter(entry => entry.kind === 'orbit-world-texture-derivative').length,
    0,
  );
  await rm(path.join(f.sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL), { recursive: true, force: true });
  await assert.rejects(
    stageNativeDemo({ ...f, destination: path.join(f.directory, 'package-missing-pins') }),
    /ENOENT|not a directory|Absolute export directory required|no such file/i,
  );
  await assertAbsent(path.join(f.directory, 'package-missing-pins'));
});

test('optional offline DXC pair stages both DLLs beside GROUND.exe with exact manifest hashes', async t => {
  const f = await fixture(t);
  const dxcPairDir = path.join(f.directory, 'offline-dxc');
  await mkdir(dxcPairDir, { recursive: true });
  const compilerBytes = windowsDll('dxcompiler-fixture');
  const validatorBytes = windowsDll('dxil-fixture');
  await writeFile(path.join(dxcPairDir, 'dxcompiler.dll'), compilerBytes);
  await writeFile(path.join(dxcPairDir, 'dxil.dll'), validatorBytes);
  const manifest = await stageNativeDemo({
    ...f,
    orbitJpegOnly: true,
    dxcPairDir: await realpath(dxcPairDir),
  });
  assert.equal(manifest.publicationReady, false);
  assert.equal(manifest.offlineDxcPair.redistributionCleared, false);
  assert.equal(manifest.offlineDxcPair.sourceDirectory, await realpath(dxcPairDir));
  for (const name of ['dxcompiler.dll', 'dxil.dll']) {
    const body = await readFile(path.join(dxcPairDir, name));
    assert.deepEqual(await readFile(path.join(f.destination, name)), body);
    assert.deepEqual(manifest.entries.find(entry => entry.path === name), {
      path: name,
      kind: 'offline-dxc-pair',
      bytes: body.length,
      sha256: sha256(body),
    });
  }
});

test('rejects incomplete, wrong-architecture and non-DLL offline DXC inputs without output', async t => {
  const f = await fixture(t);
  const pairRoot = path.join(f.directory, 'offline-dxc-invalid');
  await mkdir(pairRoot, { recursive: true });
  const pairDir = await realpath(pairRoot);
  const compilerBytes = windowsDll('compiler');
  await writeFile(path.join(pairDir, 'dxcompiler.dll'), compilerBytes);
  const destination = path.join(f.directory, 'package-dxc-invalid');
  for (const { setup, pattern } of [
    { setup: async () => {}, pattern: /Incomplete offline DXC pair/ },
    {
      setup: async () => {
        await writeFile(path.join(pairDir, 'dxil.dll'), windowsDll('validator'));
        const bad = windowsDll('wrong-arch');
        const pe = bad.readUInt32LE(0x3c);
        bad.writeUInt16LE(0x14c, pe + 4);
        await writeFile(path.join(pairDir, 'dxcompiler.dll'), bad);
      },
      pattern: /x64 PE32\+ DLL/,
    },
    {
      setup: async () => {
        await writeFile(path.join(pairDir, 'dxcompiler.dll'), windowsExecutable());
        await writeFile(path.join(pairDir, 'dxil.dll'), windowsDll('validator'));
      },
      pattern: /DLL image characteristic/,
    },
  ]) {
    await setup();
    await assert.rejects(
      stageNativeDemo({ ...f, destination, orbitJpegOnly: true, dxcPairDir: pairDir }),
      pattern,
    );
    await assertAbsent(destination);
  }
});

test('static CRT requirement rejects normal and delay VC imports before creating output', async t => {
  const f = await fixture(t);
  for (const names of [['VCRUNTIME140.dll', 'USER32.DLL'], ['KERNEL32.dll', 'MSVCP140.dll']]) {
    await writeFile(f.executable, windowsExecutable(...names));
    await assert.rejects(stageNativeDemo({ ...f, requireStaticCrt: true }), /Static CRT.*VC runtime DLL/);
    await assertAbsent(f.destination);
  }
});
