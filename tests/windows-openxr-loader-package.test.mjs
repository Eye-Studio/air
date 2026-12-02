import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  KHRONOS_OPENXR_LOADER_NUPKG_BASENAME,
  OPENXR_LOADER_DLL_NAME,
  assertOpenXrVulkanCargoArtifact,
  assertWindowsX64Dll,
  buildFixtureOpenXrLoaderNupkg,
  parseNativeDemoCli,
  stageNativeDemo,
} from '../tools/native-demo-package.mjs';
import {
  admitOpenXrKhronosLoaderFromNupkgBytes,
  admitOpenXrKhronosLoaderLicenseFromBytes,
  assertOpenXrKhronosLoaderLicensePath,
  assertOpenXrLoaderStagingPathsDisjoint,
  assertOpenXrKhronosLoaderNupkgPath,
  attachOpenXrKhronosLoaderLicense,
  KHRONOS_OPENXR_LOADER_APACHE_LICENSE_ORIGIN,
  stageOpenXrKhronosLoader,
  verifyKhronosOpenXrLoaderLicenseText,
  verifyOpenXrKhronosLoaderForDemoPackage,
  OPENXR_LOADER_LICENSE_PACKAGE_REL,
} from '../tools/windows-openxr-loader-package.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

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

function windowsX64DllByteTag(tag) {
  const bytes = windowsExecutable();
  const pe = bytes.readUInt32LE(0x3c);
  bytes.writeUInt16LE(bytes.readUInt16LE(pe + 22) | 0x2000, pe + 22);
  const marker = Buffer.from(`fixture:${tag}\n`);
  marker.copy(bytes, 0x200);
  return bytes;
}

function fixtureLoaderNupkg(loaderBody) {
  const nupkg = buildFixtureOpenXrLoaderNupkg({ loaderBody, omitLicense: true });
  return { nupkg, pin: sha256(nupkg) };
}

function fixtureApacheLicenseText() {
  return 'SPDX-License-Identifier: Apache-2.0\n';
}

function fixtureApacheLicenseBytes(padToBytes = undefined) {
  let body = Buffer.from(fixtureApacheLicenseText(), 'utf8');
  if (padToBytes !== undefined) {
    body = Buffer.concat([body, Buffer.alloc(Math.max(0, padToBytes - body.length), ' ')]);
  }
  return body;
}

test('verifyKhronosOpenXrLoaderLicenseText accepts Apache-2.0 markers only', () => {
  assert.equal(verifyKhronosOpenXrLoaderLicenseText('SPDX-License-Identifier: Apache-2.0\n'), 'apache-2.0-spdx');
  assert.equal(
    verifyKhronosOpenXrLoaderLicenseText('Apache License\nVersion 2.0, January 2004\n'),
    'apache-2.0',
  );
  assert.throws(() => verifyKhronosOpenXrLoaderLicenseText('Proprietary license only'));
});

test('assertOpenXrVulkanCargoArtifact requires openxr-vulkan feature', () => {
  assert.throws(() => assertOpenXrVulkanCargoArtifact({ features: ['native-jolt'] }));
  assert.doesNotThrow(() => assertOpenXrVulkanCargoArtifact({ features: ['native-jolt', 'openxr-vulkan'] }));
});

test('admitOpenXrKhronosLoaderFromNupkgBytes fail-closed on hash, member path, and PE shape', () => {
  const loaderBody = windowsX64DllByteTag('khronos-loader');
  const { nupkg, pin } = fixtureLoaderNupkg(loaderBody);
  const admitted = admitOpenXrKhronosLoaderFromNupkgBytes(nupkg, { sha256Pin: pin });
  assert.equal(admitted.loader.name, OPENXR_LOADER_DLL_NAME);
  assert.equal(admitted.loader.sha256, sha256(loaderBody));
  assert.equal(admitted.license, null);
  assert.doesNotThrow(() => assertWindowsX64Dll(admitted.loaderBody));
  assert.throws(() => admitOpenXrKhronosLoaderFromNupkgBytes(nupkg), /sha256 mismatch/);
  const wrongMember = buildFixtureOpenXrLoaderNupkg({ loaderBody, wrongLoaderMember: true });
  assert.throws(
    () => admitOpenXrKhronosLoaderFromNupkgBytes(wrongMember, { sha256Pin: sha256(wrongMember) }),
    /lacks native\/x64\/release\/bin\/openxr_loader\.dll/,
  );
  const badPe = buildFixtureOpenXrLoaderNupkg({ loaderBody: Buffer.from('not-pe') });
  assert.throws(
    () => admitOpenXrKhronosLoaderFromNupkgBytes(badPe, { sha256Pin: sha256(badPe) }),
    /PE32\+ DLL/,
  );
});

test('nupkg path policy rejects basename, dll inputs, and overlaps before output', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'air-openxr-nupkg-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const loaderBody = windowsX64DllByteTag('path-policy');
  const { nupkg, pin } = fixtureLoaderNupkg(loaderBody);
  const good = path.join(root, KHRONOS_OPENXR_LOADER_NUPKG_BASENAME);
  await writeFile(good, nupkg);
  await assert.rejects(assertOpenXrKhronosLoaderNupkgPath(path.join(root, 'wrong-name.nupkg')));
  await assert.rejects(assertOpenXrKhronosLoaderNupkgPath(path.join(root, 'vendor.dll')));
  await assert.rejects(assertOpenXrKhronosLoaderNupkgPath('relative/OpenXR.Loader.1.1.65.nupkg'));
  await assert.rejects(
    verifyOpenXrKhronosLoaderForDemoPackage(good),
    /sha256 mismatch/,
  );
  const pinnedPath = path.join(root, 'pinned.nupkg');
  await writeFile(pinnedPath, nupkg);
  await assert.rejects(assertOpenXrKhronosLoaderNupkgPath(pinnedPath), /must be OpenXR/);
  assert.throws(
    () => assertOpenXrLoaderStagingPathsDisjoint({ nupkgPath: good, destination: path.dirname(good) }),
    /overlap/,
  );
});

test('admitOpenXrKhronosLoaderLicenseFromBytes enforces pinned digest and SPDX', () => {
  const licenseBody = fixtureApacheLicenseBytes(40);
  const licensePin = sha256(licenseBody);
  const licenseAdmitted = admitOpenXrKhronosLoaderLicenseFromBytes(licenseBody, {
    sha256Pin: licensePin,
    bytesPin: licenseBody.length,
  });
  assert.equal(licenseAdmitted.license.origin, KHRONOS_OPENXR_LOADER_APACHE_LICENSE_ORIGIN);
  assert.equal(licenseAdmitted.license.sha256, licensePin);
  assert.throws(
    () => admitOpenXrKhronosLoaderLicenseFromBytes(licenseBody),
    /byte length mismatch/,
  );
  assert.throws(
    () => admitOpenXrKhronosLoaderLicenseFromBytes(licenseBody, {
      sha256Pin: '0'.repeat(64),
      bytesPin: licenseBody.length,
    }),
    /sha256 mismatch/,
  );
  assert.throws(
    () => admitOpenXrKhronosLoaderLicenseFromBytes(Buffer.from('Proprietary\n'), {
      sha256Pin: sha256(Buffer.from('Proprietary\n')),
      bytesPin: 12,
    }),
    /not in supported verified set/,
  );
});

test('openxr loader license path rejects symlink, alias, and orphan CLI', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'air-openxr-license-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const licenseBody = fixtureApacheLicenseBytes(48);
  const licensePath = path.join(root, 'Apache-2.0.txt');
  await writeFile(licensePath, licenseBody);
  await assert.doesNotReject(assertOpenXrKhronosLoaderLicensePath(licensePath));
  await assert.rejects(assertOpenXrKhronosLoaderLicensePath('relative/Apache-2.0.txt'));
  const base = ['node', 'tools/native-demo-package.mjs', 'cargo.jsonl', 'C:/out'];
  assert.throws(
    () => parseNativeDemoCli([...base, '--openxr-khronos-loader-license', licensePath]),
    /requires --openxr-khronos-loader-nupkg/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--openxr-khronos-loader-license', 'relative/Apache-2.0.txt']),
    /absolute/,
  );
});

test('CLI rejects relative, duplicate, and vendor-dll openxr loader inputs', () => {
  const base = ['node', 'tools/native-demo-package.mjs', 'cargo.jsonl', 'C:/out'];
  const abs = path.resolve('C:/packages/OpenXR.Loader.1.1.65.nupkg');
  assert.throws(
    () => parseNativeDemoCli([...base, '--openxr-khronos-loader-nupkg', 'relative/pkg.nupkg']),
    /absolute/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--openxr-khronos-loader-nupkg']),
    /Missing value/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--openxr-khronos-loader-nupkg', abs, '--openxr-khronos-loader-nupkg', abs]),
    /Duplicate/,
  );
  assert.throws(
    () => parseNativeDemoCli([...base, '--openxr-khronos-loader-nupkg', 'C:/Steam/openxr_loader.dll']),
    /nupkg, not a vendor DLL/,
  );
  const cli = parseNativeDemoCli([...base, '--openxr-khronos-loader-nupkg', abs]);
  assert.equal(cli.openXrKhronosLoaderNupkg, abs);
});

test('default demo staging omits openxr loader; opt-in requires openxr-vulkan cargo artifact', async t => {
  const temporaryRoot = await realpath(os.tmpdir());
  const directory = await realpath(await mkdtemp(path.join(temporaryRoot, 'air-openxr-demo-')));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const sourceRoot = path.join(directory, 'source');
  const generated = path.join(directory, 'generated');
  const executable = path.join(directory, 'build', 'game.exe');
  const cargoReport = path.join(directory, 'cargo.jsonl');
  const destination = path.join(directory, 'package-default');
  const put = async (file, bytes) => {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  };
  await put(executable, windowsExecutable());
  const bakedBins = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight', 'indices'];
  await put(path.join(sourceRoot, 'assets/character/baked-v5/manifest.json'), JSON.stringify({
    version: 5,
    mesh: {
      attributes: Object.fromEntries(bakedBins.filter(name => name !== 'indices')
        .map(name => [name, { file: `${name}.bin` }])),
      indices: { file: 'indices.bin' },
    },
  }));
  for (const name of bakedBins) {
    await put(path.join(sourceRoot, `assets/character/baked-v5/${name}.bin`), `fixture:${name}\n`);
  }
  await put(path.join(sourceRoot, 'engine/character/material-textures.json'), JSON.stringify({
    color: 'Shared.PNG', metallic: 'Shared.PNG', normal: 'Normal.png', roughness: 'Rough.png',
  }));
  await put(path.join(sourceRoot, 'assets/character/textures/Shared.PNG'), 'c');
  await put(path.join(sourceRoot, 'assets/character/textures/Normal.png'), 'n');
  await put(path.join(sourceRoot, 'assets/character/textures/Rough.png'), 'r');
  await put(path.join(generated, 'rocket-mission.json'), JSON.stringify({
    render: { mesh: 'assets/models/rocket/mesh.json', texture: 'assets/models/rocket/atlas.png' },
  }));
  await put(path.join(sourceRoot, 'assets/models/rocket/mesh.json'), '{}');
  await put(path.join(sourceRoot, 'assets/models/rocket/atlas.png'), 'a');
  await put(path.join(sourceRoot, 'assets/earth_bmng_august_16384.jpg'), 'earth');
  await put(path.join(sourceRoot, 'assets/earth_black_marble_8192.jpg'), 'marble');
  await put(path.join(sourceRoot, 'assets/lab/floor_smoked_oak.png'), 'lab1');
  await put(path.join(sourceRoot, 'assets/lab/wall_plaster.jpg'), 'lab2');
  for (const id of ['assets/README.md', 'assets/models/rocket/README.md',
    'assets/ui/ground/oswald-license.txt', 'assets/ui/ground/inter-license.txt']) {
    await put(path.join(sourceRoot, id), `fixture:${id}\n`);
  }
  await put(path.join(sourceRoot, 'native/Cargo.toml'), '[package]\nname = "fixture"\n');
  const messages = [
    { reason: 'build-script-executed', package_id: 'fixture-game', out_dir: generated },
    { reason: 'compiler-artifact', package_id: 'fixture-game',
      manifest_path: path.join(sourceRoot, 'native/Cargo.toml'),
      target: { name: 'gl-native', kind: ['bin'] }, executable,
      features: ['native-jolt'], profile: { opt_level: '3', debug_assertions: false, test: false } },
    { reason: 'build-finished', success: true },
  ];
  await writeFile(cargoReport, messages.map(row => JSON.stringify(row)).join('\n') + '\n');
  execFileSync('git', ['init', '--quiet'], { cwd: sourceRoot });
  execFileSync('git', ['add', 'native/Cargo.toml'], { cwd: sourceRoot });
  execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=f@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${path.join(directory, 'no-hooks')}`,
    'commit', '--quiet', '-m', 'fixture'], { cwd: sourceRoot });

  const loaderBody = windowsX64DllByteTag('staged-loader');
  const { nupkg, pin } = fixtureLoaderNupkg(loaderBody);
  const nupkgPath = path.join(directory, KHRONOS_OPENXR_LOADER_NUPKG_BASENAME);
  await writeFile(nupkgPath, nupkg);
  const pinFromDisk = sha256(await readFile(nupkgPath));

  const without = await stageNativeDemo({
    sourceRoot,
    cargoReport,
    destination,
    orbitJpegOnly: true,
  });
  assert.equal(without.openXrKhronosLoader, null);
  assert.equal(without.entries.filter(entry => entry.kind === 'openxr-khronos-loader').length, 0);
  await assert.rejects(lstat(path.join(destination, OPENXR_LOADER_DLL_NAME)), { code: 'ENOENT' });

  await assert.rejects(stageNativeDemo({
    sourceRoot,
    cargoReport,
    destination: path.join(directory, 'package-no-feature'),
    orbitJpegOnly: true,
    openXrKhronosLoaderNupkg: nupkgPath,
  }), /openxr-vulkan/);

  messages[1].features = ['native-jolt', 'openxr-vulkan'];
  await writeFile(cargoReport, messages.map(row => JSON.stringify(row)).join('\n') + '\n');
  const optInDest = path.join(directory, 'package-openxr');
  const localQa = await stageNativeDemo({
    sourceRoot,
    cargoReport,
    destination: optInDest,
    orbitJpegOnly: true,
    openXrKhronosLoaderNupkg: nupkgPath,
    openXrKhronosLoaderNupkgVerifyOptions: { sha256Pin: pinFromDisk },
  });
  assert.equal(localQa.publicationReady, false);
  assert.ok(localQa.openXrKhronosLoader);
  assert.equal(localQa.openXrKhronosLoader.license, null);
  assert.ok(!JSON.stringify(localQa.openXrKhronosLoader).includes(directory));
  const staged = await readFile(path.join(optInDest, OPENXR_LOADER_DLL_NAME));
  assert.deepEqual(staged, loaderBody);
  assert.equal(localQa.entries.find(entry => entry.path === OPENXR_LOADER_LICENSE_PACKAGE_REL), undefined);

  const licenseBody = fixtureApacheLicenseBytes(56);
  const licensePath = path.join(directory, 'Apache-2.0.txt');
  await writeFile(licensePath, licenseBody);
  const licenseDest = path.join(directory, 'package-openxr-license');
  const manifest = await stageNativeDemo({
    sourceRoot,
    cargoReport,
    destination: licenseDest,
    orbitJpegOnly: true,
    openXrKhronosLoaderNupkg: nupkgPath,
    openXrKhronosLoaderNupkgVerifyOptions: { sha256Pin: pinFromDisk },
    openXrKhronosLoaderLicense: licensePath,
    openXrKhronosLoaderLicenseVerifyOptions: {
      sha256Pin: sha256(licenseBody),
      bytesPin: licenseBody.length,
    },
  });
  assert.equal(manifest.publicationReady, false);
  assert.ok(manifest.openXrKhronosLoader?.license);
  assert.equal(manifest.openXrKhronosLoader.license.origin, KHRONOS_OPENXR_LOADER_APACHE_LICENSE_ORIGIN);
  const licenseEntry = manifest.entries.find(entry => entry.path === OPENXR_LOADER_LICENSE_PACKAGE_REL);
  assert.ok(licenseEntry);
  assert.deepEqual(await readFile(path.join(licenseDest, OPENXR_LOADER_LICENSE_PACKAGE_REL)), licenseBody);
  assert.throws(() => admitOpenXrKhronosLoaderFromNupkgBytes(nupkg), /sha256 mismatch/);
  assert.doesNotThrow(() => admitOpenXrKhronosLoaderFromNupkgBytes(nupkg, { sha256Pin: pinFromDisk }));

  const loaderBody2 = windowsX64DllByteTag('attach-license');
  const { nupkg: nupkg2, pin: pin2 } = fixtureLoaderNupkg(loaderBody2);
  const bare = admitOpenXrKhronosLoaderFromNupkgBytes(nupkg2, { sha256Pin: pin2 });
  const licenseAdmitted = admitOpenXrKhronosLoaderLicenseFromBytes(licenseBody, {
    sha256Pin: sha256(licenseBody),
    bytesPin: licenseBody.length,
  });
  assert.throws(
    () => attachOpenXrKhronosLoaderLicense(bare, { license: null }),
    /license admitted snapshot required/,
  );
  assert.ok(attachOpenXrKhronosLoaderLicense(bare, licenseAdmitted).license);
});