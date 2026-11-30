import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE,
  ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY,
  ORBIT_WORLD_TEXTURE_PACKAGE_REL,
  ORBIT_WORLD_TEXTURE_PINNED_REL,
  buildPackageManifestSlice,
  pixelSha256,
  stageOrbitWorldTextureDerivatives,
  verifyOrbitDerivativeExportForPackage,
} from '../tools/helpers/orbit-world-texture-derivative-package.mjs';
import { ORBIT_WORLD_TEXTURE_SOURCES } from '../tools/helpers/orbit-world-texture-prebake-contract.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function tinyExport(t, { width = 4, height = 2 } = {}) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'air-orbit-deriv-pkg-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const sourceRoot = path.join(base, 'source');
  const exportDir = path.join(base, 'export');
  await mkdir(sourceRoot, { recursive: true });
  await mkdir(exportDir, { recursive: true });
  const textures = [];
  for (const [slot, sourceRel] of Object.entries(ORBIT_WORLD_TEXTURE_SOURCES)) {
    const sourcePath = path.join(sourceRoot, sourceRel);
    await mkdir(path.dirname(sourcePath), { recursive: true });
    const sourceBody = Buffer.from(`fixture-jpeg-${slot}\n`);
    await writeFile(sourcePath, sourceBody);
    const png = new PNG({ width, height });
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) png.data[i * 4 + c] = slot === 'ground' ? 90 + c : c * 8;
      png.data[i * 4 + 3] = 255;
    }
    const pngFile = `${slot}.prebaked.png`;
    const pngBytes = PNG.sync.write(png);
    await writeFile(path.join(exportDir, pngFile), pngBytes);
    const rgbaFile = `${slot}.rgba.bin`;
    textures.push({
      slot,
      source: sourceRel,
      sourceBytes: sourceBody.length,
      sourceSha256: sha(sourceBody),
      cap: 4096,
      width,
      height,
      pixelSha256: pixelSha256(width, height, png.data),
      rgbaBytes: png.data.length,
      rgbaFile,
      pngFile,
      rgbaSha256: sha(Buffer.alloc(png.data.length)),
      pngSha256: sha(pngBytes),
      timingMs: { jpegDecodeResizeRgba: 10, pngWrite: 1, pngDecodeRgba: 2 },
    });
  }
  const manifest = {
    schema: 1,
    purpose: ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE,
    defaultIntegration: false,
    noJpegReencode: true,
    overlapEvidenceMs: { warmedAb: 1, baselineAb: 2, minAcceptedGain: 8 },
    textures,
  };
  await writeFile(path.join(exportDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { sourceRoot: await realpath(sourceRoot), exportDir: await realpath(exportDir), manifest, textures };
}

test('package manifest slice keeps pins and drops QA timing audit fields', async t => {
  const f = await tinyExport(t);
  const slice = buildPackageManifestSlice(f.manifest);
  assert.equal(slice.packageDelivery, ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY);
  assert.doesNotMatch(JSON.stringify(slice), /timingMs|overlapEvidenceMs/);
  assert.equal(slice.textures.length, 2);
  assert.equal(slice.textures[0].pngSha256, f.textures[0].pngSha256);
});

test('verify rejects source digest mismatch before package copy', async t => {
  const f = await tinyExport(t);
  const badSource = path.join(f.sourceRoot, ORBIT_WORLD_TEXTURE_SOURCES.ground);
  await writeFile(badSource, Buffer.from('tampered\n'));
  await assert.rejects(
    () => verifyOrbitDerivativeExportForPackage(f.exportDir, f.sourceRoot),
    /sourceSha256|Assertion/,
  );
});

test('verify checks png digest, dimensions, and decoded pixelSha256', async t => {
  const f = await tinyExport(t, { width: 3, height: 3 });
  const verified = await verifyOrbitDerivativeExportForPackage(f.exportDir, f.sourceRoot);
  assert.ok(verified.packageBytes > 0);
  assert.ok(verified.manifestBytes < 4096, 'package manifest stays small');
  const night = verified.textures.find(row => row.slot === 'night');
  assert.equal(night.width, 3);
  assert.ok(night.pngBytes < 512, 'fixture png stays tiny');
});

test('stage copies only manifest and lossless png files', async t => {
  const f = await tinyExport(t);
  const destination = path.join(path.dirname(f.exportDir), 'package');
  await mkdir(destination);
  const staged = await stageOrbitWorldTextureDerivatives({
    exportDir: f.exportDir,
    sourceRoot: f.sourceRoot,
    destination,
  });
  assert.equal(staged.totalBytes, staged.files.reduce((sum, row) => sum + row.bytes, 0));
  assert.equal(staged.files.length, 3);
  await assert.rejects(() => stat(path.join(destination, 'ground.rgba.bin')), { code: 'ENOENT' });
  const manifest = JSON.parse(
    await readFile(path.join(destination, ORBIT_WORLD_TEXTURE_PACKAGE_REL, 'manifest.json'), 'utf8'),
  );
  assert.equal(manifest.packageDelivery, ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY);
  for (const file of staged.files) {
    const bytes = await readFile(path.join(destination, file.path));
    assert.equal(sha(bytes), file.sha256, file.path);
  }
});

test('contract keeps packaged path aligned with demo staging', () => {
  assert.equal(ORBIT_WORLD_TEXTURE_PACKAGE_REL, 'assets/orbit-world-texture-derivatives');
  assert.equal(ORBIT_WORLD_TEXTURE_PINNED_REL, 'native/release-assets/orbit-world-texture-derivatives');
  assert.equal(ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY, 'png-only');
  assert.ok(ORBIT_WORLD_TEXTURE_PINNED_REL.startsWith('native/'));
  assert.notEqual(ORBIT_WORLD_TEXTURE_PINNED_REL, ORBIT_WORLD_TEXTURE_PACKAGE_REL);
});

test('stage can write verified pins into the native-only release asset path', async t => {
  const f = await tinyExport(t);
  const destination = path.join(path.dirname(f.exportDir), 'repo-root');
  await mkdir(destination);
  const staged = await stageOrbitWorldTextureDerivatives({
    exportDir: f.exportDir,
    sourceRoot: f.sourceRoot,
    destination,
    packageRel: ORBIT_WORLD_TEXTURE_PINNED_REL,
  });
  assert.equal(staged.packageRel, ORBIT_WORLD_TEXTURE_PINNED_REL);
  assert.equal(staged.files.length, 3);
  for (const file of staged.files) {
    assert.ok(file.path.startsWith(`${ORBIT_WORLD_TEXTURE_PINNED_REL}/`));
    const bytes = await readFile(path.join(destination, file.path));
    assert.equal(sha(bytes), file.sha256, file.path);
  }
});


test('native loader symbols cover packaged subdir and png-only delivery', () => {
  const derivative = readFileSync(
    new URL('../native/src/gfx/orbit_world_texture_derivative.rs', import.meta.url),
    'utf8',
  ).replaceAll('\r\n', '\n');
  assert.match(derivative, /pub const PACKAGED_DERIVATIVE_REL: &str = "assets\/orbit-world-texture-derivatives"/);
  assert.match(derivative, /resolve_derivative_dir/);
  assert.match(derivative, /package decode/);
  assert.match(derivative, /derivative_dir_from_env/);
});
