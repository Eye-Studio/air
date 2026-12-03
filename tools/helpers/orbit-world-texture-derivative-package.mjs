/** Package-time Orbit world-texture derivatives; QA runtime still uses env + optional rgba.bin. */
import assert from 'node:assert/strict';
import { access, copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join, posix, resolve } from 'node:path';
import {
  ORBIT_WORLD_TEXTURE_CAP,
  ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY,
  ORBIT_WORLD_TEXTURE_PACKAGE_REL,
  ORBIT_WORLD_TEXTURE_PINNED_REL,
  ORBIT_WORLD_TEXTURE_SOURCES,
} from './orbit-world-texture-prebake-contract.mjs';

export {
  ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY,
  ORBIT_WORLD_TEXTURE_PACKAGE_REL,
  ORBIT_WORLD_TEXTURE_PINNED_REL,
};
export const ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE = 'orbit-native-world-texture-qa-prebake';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function pixelSha256(width, height, pixels) {
  const widthLe = Buffer.alloc(4);
  const heightLe = Buffer.alloc(4);
  widthLe.writeUInt32LE(width);
  heightLe.writeUInt32LE(height);
  return createHash('sha256').update(widthLe).update(heightLe).update(pixels).digest('hex');
}

function packageTexturePin(entry) {
  return {
    slot: entry.slot,
    source: entry.source,
    sourceBytes: entry.sourceBytes,
    sourceSha256: entry.sourceSha256,
    cap: entry.cap,
    width: entry.width,
    height: entry.height,
    pixelSha256: entry.pixelSha256,
    pngFile: entry.pngFile,
    pngSha256: entry.pngSha256,
    rgbaBytes: entry.rgbaBytes,
    rgbaFile: entry.rgbaFile,
    rgbaSha256: entry.rgbaSha256,
  };
}

/** Lossless PNG + manifest pins copied into the Windows demo; rgba/audit files stay in QA export only. */
export function buildPackageManifestSlice(verifiedManifest) {
  assert.equal(verifiedManifest.schema, 1);
  assert.equal(verifiedManifest.purpose, ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE);
  assert.ok(Array.isArray(verifiedManifest.textures) && verifiedManifest.textures.length === 2);
  return {
    schema: 1,
    purpose: ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE,
    packageDelivery: ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY,
    noJpegReencode: verifiedManifest.noJpegReencode ?? true,
    defaultIntegration: false,
    textures: verifiedManifest.textures.map(packageTexturePin),
  };
}

/**
 * Validates a verified QA export against sourceRoot JPEGs before package copy.
 * Confirms manifest pins, PNG file digests, dimensions, and decoded pixelSha256.
 */
export async function verifyOrbitDerivativeExportForPackage(exportDir, sourceRoot) {
  assert.ok(typeof exportDir === 'string' && isAbsolute(exportDir), 'Absolute export directory required');
  assert.ok(typeof sourceRoot === 'string' && isAbsolute(sourceRoot), 'Absolute source root required');
  const manifestPath = resolve(exportDir, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.purpose, ORBIT_WORLD_TEXTURE_MANIFEST_PURPOSE);
  assert.equal(manifest.textures.length, 2);
  const slots = new Set(manifest.textures.map(row => row.slot));
  assert.deepEqual([...slots].sort(), ['ground', 'night']);
  let packageBytes = 0;
  const textures = [];
  for (const entry of manifest.textures) {
    assert.equal(entry.cap, ORBIT_WORLD_TEXTURE_CAP);
    assert.equal(entry.source, ORBIT_WORLD_TEXTURE_SOURCES[entry.slot]);
    const sourcePath = resolve(sourceRoot, entry.source);
    const sourceStat = await stat(sourcePath);
    assert.equal(sourceStat.size, entry.sourceBytes, entry.slot);
    const sourceSha256 = sha(await readFile(sourcePath));
    assert.equal(sourceSha256, entry.sourceSha256, entry.slot);
    const pngPath = resolve(exportDir, entry.pngFile);
    const pngBytes = await readFile(pngPath);
    assert.equal(sha(pngBytes), entry.pngSha256, entry.pngFile);
  packageBytes += pngBytes.length;
    const { PNG } = await import('pngjs');
    const decoded = PNG.sync.read(pngBytes);
    assert.equal(decoded.width, entry.width, `${entry.slot} width`);
    assert.equal(decoded.height, entry.height, `${entry.slot} height`);
    const pixels = Buffer.from(decoded.data);
    assert.equal(pixelSha256(decoded.width, decoded.height, pixels), entry.pixelSha256, entry.slot);
    textures.push({
      slot: entry.slot,
      pngFile: entry.pngFile,
      pngBytes: pngBytes.length,
      pngSha256: entry.pngSha256,
      width: entry.width,
      height: entry.height,
      pixelSha256: entry.pixelSha256,
    });
  }
  return {
    exportDir,
    manifestPath,
    packageManifest: buildPackageManifestSlice(manifest),
    textures,
    packageBytes,
    manifestBytes: Buffer.byteLength(JSON.stringify(buildPackageManifestSlice(manifest), null, 2) + '\n'),
  };
}

/** Inventory paths staged under the packaged runtime root (Android air-runtime / Windows demo). */
export function orbitDerivativeRuntimeInventoryIds(stagedFiles) {
  assert.ok(Array.isArray(stagedFiles) && stagedFiles.length > 0);
  return stagedFiles.map(row => {
    assert.ok(typeof row.path === 'string' && row.path.startsWith(`${ORBIT_WORLD_TEXTURE_PACKAGE_REL}/`));
    return row.path;
  }).sort();
}

export function orbitDerivativeRuntimeInventoryIdsFromVerified(verified, packageRel = ORBIT_WORLD_TEXTURE_PACKAGE_REL) {
  const paths = [
    posix.join(packageRel, 'manifest.json'),
    ...verified.textures.map(entry => posix.join(packageRel, entry.pngFile)),
  ];
  return orbitDerivativeRuntimeInventoryIds(paths.map(path => ({ path })));
}

/**
 * Pinned release export when mode is auto; explicit absolute export otherwise.
 * Auto misses keep authored JPEG staging (no dummy PNGs). Explicit exports fail closed.
 */
export async function resolveOrbitDerivativeExportDir(sourceRoot, { mode = 'auto', exportDir } = {}) {
  assert.ok(typeof sourceRoot === 'string' && sourceRoot.length > 0);
  if (mode === 'off') return undefined;
  if (exportDir !== undefined) {
    assert.ok(typeof exportDir === 'string' && isAbsolute(exportDir), 'Absolute export directory required');
    await verifyOrbitDerivativeExportForPackage(exportDir, sourceRoot);
    return resolve(exportDir);
  }
  if (mode !== 'auto') throw Error(`Unsupported orbit derivative mode: ${mode}`);
  const pinned = resolve(sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL, 'manifest.json');
  try {
    await access(pinned);
  } catch {
    return undefined;
  }
  try {
    await verifyOrbitDerivativeExportForPackage(resolve(sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL), sourceRoot);
    return resolve(sourceRoot, ORBIT_WORLD_TEXTURE_PINNED_REL);
  } catch {
    return undefined;
  }
}

export async function stageOrbitWorldTextureDerivatives({
  exportDir,
  sourceRoot,
  destination,
  packageRel = ORBIT_WORLD_TEXTURE_PACKAGE_REL,
}) {
  assert.ok(typeof packageRel === 'string' && packageRel.length > 0 && !packageRel.includes('\\'));
  assert.ok(!packageRel.startsWith('/') && !packageRel.split('/').includes('..'));
  const verified = await verifyOrbitDerivativeExportForPackage(exportDir, sourceRoot);
  const targetDir = join(destination, packageRel);
  await mkdir(targetDir, { recursive: true });
  const copied = [];
  for (const entry of verified.textures) {
    const from = resolve(exportDir, entry.pngFile);
    const to = join(targetDir, entry.pngFile);
    await copyFile(from, to);
    const bytes = await readFile(to);
    assert.equal(sha(bytes), entry.pngSha256);
    copied.push({
      path: posix.join(packageRel, entry.pngFile),
      bytes: bytes.length,
      sha256: entry.pngSha256,
    });
  }
  const manifestRel = posix.join(packageRel, 'manifest.json');
  const manifestBody = JSON.stringify(verified.packageManifest, null, 2) + '\n';
  await writeFile(join(destination, manifestRel), manifestBody);
  const manifestSha256 = sha(Buffer.from(manifestBody));
  copied.push({
    path: manifestRel,
    bytes: manifestBody.length,
    sha256: manifestSha256,
  });
  const totalBytes = copied.reduce((sum, row) => sum + row.bytes, 0);
  return {
    kind: 'orbit-world-texture-derivatives',
    delivery: ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY,
    exportDir,
    packageRel,
    files: copied,
    totalBytes,
    textures: verified.textures,
  };
}
