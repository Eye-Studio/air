import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assetId, nativeRuntimeAssets } from './native-demo-package.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function portableAssetId(id) {
  assetId(id);
  if (/[\x00-\x1f\x7f-\x9f<>"|?*]/.test(id) || id.split('/').some(part => /[. ]$/.test(part)
      || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(part.split('.')[0].replace(/ +$/, '')))) {
    throw Error('Nonportable asset identifier');
  }
  return id;
}

export function validateAssetInventory(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2048) throw Error('Invalid asset inventory');
  ids.forEach(portableAssetId);
  const names = new Set(ids.map(id => id.toLowerCase()));
  if (names.size !== ids.length) throw Error('Case-ambiguous asset inventory');
  for (const name of names) for (let i = name.indexOf('/'); i >= 0; i = name.indexOf('/', i + 1)) {
    if (names.has(name.slice(0, i))) throw Error('File/directory conflict in asset inventory');
  }
}

/** Stage APK asset inputs only, not an APK or a redistribution clearance. */
export async function stageAndroidAssets({ sourceRoot = root, destination, rocket }) {
  sourceRoot = await realpath(sourceRoot);
  const json = async id => JSON.parse(await readFile(path.join(sourceRoot, id), 'utf8'));
  const ids = nativeRuntimeAssets(await json('assets/character/baked-v5/manifest.json'),
    await json('engine/character/material-textures.json'), rocket);
  validateAssetInventory(ids);
  const files = []; let total = 0;
  // Validate and hash the entire allowlist before creating any output.
  for (const id of ids) {
    if (/[\x00-\x1f\x7f]/.test(id)) throw Error('Control character in asset identifier');
    const parts = id.split('/'); let cursor = sourceRoot;
    for (const [i, part] of parts.entries()) {
      cursor = path.join(cursor, part);
      const stat = await lstat(cursor);
      if (stat.isSymbolicLink() || (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
        throw Error(`Required regular asset path: ${id}`);
      }
    }
    const stat = await lstat(cursor);
    if (stat.size > 256 * 1024 ** 2 || (total += stat.size) > 512 * 1024 ** 2) {
      throw Error('Asset package exceeds extraction budget');
    }
    const bytes = await readFile(cursor);
    if (bytes.length !== stat.size) throw Error(`Asset changed while staging: ${id}`);
    files.push({ path: id, bytes: bytes.length, sha256: digest(bytes) });
  }
  const manifest = { schemaVersion: 1, files };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  if (Buffer.byteLength(text) > 1024 ** 2) throw Error('Manifest exceeds extraction budget');
  destination = path.resolve(destination);
  await mkdir(destination); // New destination only; no merging or destructive cleanup.
  const payload = path.join(destination, 'air-runtime');
  await mkdir(payload);
  for (const entry of files) {
    const target = path.join(payload, entry.path);
    await mkdir(path.dirname(target), { recursive: true });
    await copyFile(path.join(sourceRoot, entry.path), target);
    const copied = await readFile(target);
    if (copied.length !== entry.bytes || digest(copied) !== entry.sha256) {
      throw Error(`Asset changed during copy: ${entry.path}`);
    }
  }
  // Presence of this file authorizes extraction; never publish it for partial copies.
  await writeFile(path.join(payload, 'manifest.json'), text, { flag: 'wx' });
  return { manifest, manifestSha256: digest(Buffer.from(text)), bytes: total,
    publicationReady: false, apkBuilt: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 4) throw Error('Usage: node tools/android-assets-package.mjs <generated-rocket-mission.json> <new-output-directory>');
  const rocket = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const result = await stageAndroidAssets({ destination: process.argv[3], rocket });
  console.log(JSON.stringify({ files: result.manifest.files.length, bytes: result.bytes,
    manifestSha256: result.manifestSha256, publicationReady: false, apkBuilt: false }, null, 2));
}
