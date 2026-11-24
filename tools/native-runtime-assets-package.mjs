import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetId, nativeRuntimeAssets } from './native-runtime-asset-inventory.mjs';
import {
  CHARACTER_LOD_RUNTIME_LEAVES,
  resolveExplicitCharacterLodPackageInput,
  validateCharacterLodPackageSource,
} from './character-lod-runtime-assets.mjs';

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

/**
 * Optional explicit cooked astronaut LOD package directory.
 * Unset/blank → omitted (default inventory unchanged). Absent/corrupt → fail closed.
 */
function resolveOptionalCharacterLodEntries(characterLodPackageDir) {
  const resolved = resolveExplicitCharacterLodPackageInput(characterLodPackageDir);
  if (!resolved) return { entries: [], sources: new Map() };
  const validated = validateCharacterLodPackageSource(resolved);
  if (!validated.ok || !validated.inventory
      || validated.inventory.length !== CHARACTER_LOD_RUNTIME_LEAVES.length) {
    const detail = (validated.issues || ['invalid']).join('; ');
    throw Error(`Corrupt optional character LOD package rejected before staging: ${detail}`);
  }
  const sources = new Map();
  const entries = validated.inventory.map(entry => {
    sources.set(entry.path, path.join(resolved, entry.leaf));
    return { path: entry.path, bytes: entry.bytes, sha256: entry.sha256 };
  });
  return { entries, sources };
}

/** Stage native runtime inputs only, not a release or redistribution clearance. */
export async function stageNativeRuntimeAssets({
  sourceRoot = root,
  destination,
  rocket,
  characterLodPackageDir = null,
} = {}) {
  sourceRoot = await realpath(sourceRoot);
  const json = async id => JSON.parse(await readFile(path.join(sourceRoot, id), 'utf8'));
  const ids = nativeRuntimeAssets(await json('assets/character/baked-v5/manifest.json'),
    await json('engine/character/material-textures.json'), rocket);
  const lod = resolveOptionalCharacterLodEntries(characterLodPackageDir);
  for (const entry of lod.entries) ids.push(entry.path);
  validateAssetInventory(ids);
  const files = []; let total = 0;
  const lodByPath = new Map(lod.entries.map(entry => [entry.path, entry]));
  // Validate and hash the entire allowlist before creating any output.
  for (const id of ids) {
    if (/[\x00-\x1f\x7f]/.test(id)) throw Error('Control character in asset identifier');
    const lodEntry = lodByPath.get(id);
    if (lodEntry) {
      if (lodEntry.bytes > 256 * 1024 ** 2 || (total += lodEntry.bytes) > 512 * 1024 ** 2) {
        throw Error('Asset package exceeds extraction budget');
      }
      files.push({ path: lodEntry.path, bytes: lodEntry.bytes, sha256: lodEntry.sha256 });
      continue;
    }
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
    const from = lod.sources.get(entry.path) ?? path.join(sourceRoot, entry.path);
    await copyFile(from, target);
    const copied = await readFile(target);
    if (copied.length !== entry.bytes || digest(copied) !== entry.sha256) {
      throw Error(`Asset changed during copy: ${entry.path}`);
    }
  }
  // Presence of this file authorizes extraction; never publish it for partial copies.
  await writeFile(path.join(payload, 'manifest.json'), text, { flag: 'wx' });
  return { manifest, manifestSha256: digest(Buffer.from(text)), bytes: total,
    publicationReady: false };
}
