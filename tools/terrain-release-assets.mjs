import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ETOPO_RELEASE_FILES, verifyEtopoReleasePack } from './etopo-release-pack.mjs';
import { includeBmngPyramidReleaseAsset } from './bmng-pyramid-pack.mjs';
import detailPreparation from '../assets/world/imagery/esa-worldcover-2021/annual-v2/preparation.json' with { type: 'json' };

const DETAIL_ROOT = 'assets/world/imagery/esa-worldcover-2021';
const DETAIL_FILES = ['annual-v2/preparation.json', 'annual-v2/recipe.json',
  ...detailPreparation.tiles.map(tile => `annual-v2/${tile.file}`)];

export const TERRAIN_RELEASE_ROOT = 'assets/world/terrain';
export const TERRAIN_RELEASE_FILES = Object.freeze([
  'patches/earth-spawn-z14.json', 'patches/earth-spawn-z14.mesh.bin',
  'regions/earth-spawn/region.json', 'ATTRIBUTION.txt',
  'global/relief-10min.airdem', 'global/relief-10min.json', 'global/provenance.json',
  ...[8191, 8192, 8193].flatMap(x => [7114, 7115, 7116]
    .map(y => `regions/earth-spawn/14/${x}/${y}.png`)),
  ...ETOPO_RELEASE_FILES.map(file => `global/tiles-60s/${file}`),
]);

export function includeReleaseAsset(relativePath) {
  const path = relativePath.replaceAll('\\', '/');
  // Regional research has no verified release manifest/material integration yet.
  if (/^assets\/world\/imagery\/swissimage(?:\/|$)/.test(path)) return false;
  if (path === DETAIL_ROOT) return true;
  if (path.startsWith(`${DETAIL_ROOT}/`)) {
    const suffix = path.slice(DETAIL_ROOT.length + 1);
    return DETAIL_FILES.some(file => file === suffix || file.startsWith(`${suffix}/`));
  }
  if (/^assets\/world\/imagery\/nasa-bmng-august\/tiles-lod(?:\/|$)/.test(path)) return includeBmngPyramidReleaseAsset(path);
  if (/^assets\/world\/imagery\/nasa-bmng-august\/source(?:\/|$)/.test(path)) return false;
  if (/^assets\/world\/imagery\/nasa-bmng-august\/tiles(?:\/|$)/.test(path)) return false;
  if (path === TERRAIN_RELEASE_ROOT) return true;
  if (!path.startsWith(`${TERRAIN_RELEASE_ROOT}/`)) return true;
  const suffix = path.slice(TERRAIN_RELEASE_ROOT.length + 1);
  return TERRAIN_RELEASE_FILES.some(file => file === suffix || file.startsWith(`${suffix}/`));
}

export async function assertTerrainReleaseAssets(root) {
  const base = join(root, TERRAIN_RELEASE_ROOT);
  const read = async (path, maxBytes) => {
    const info = await stat(join(base, path));
    if (!info.isFile() || info.size === 0 || info.size > maxBytes) {
      throw new Error(`Terrain release asset budget/type: ${path}`);
    }
    return readFile(join(base, path));
  };
  const verify = (bytes, sha, path) => {
    if (!/^[0-9a-f]{64}$/.test(sha) || createHash('sha256').update(bytes).digest('hex') !== sha) {
      throw new Error(`Terrain release asset SHA mismatch: ${path}`);
    }
  };
  const patch = JSON.parse(await read(TERRAIN_RELEASE_FILES[0], 65536));
  if (patch.version !== 1 || patch.mesh?.file !== 'earth-spawn-z14.mesh.bin') {
    throw new Error('Unsupported terrain release mesh manifest');
  }
  verify(await read(TERRAIN_RELEASE_FILES[1], 1024 * 1024), patch.meshSha256, patch.mesh.file);
  const region = JSON.parse(await read(TERRAIN_RELEASE_FILES[2], 65536));
  const tiles = TERRAIN_RELEASE_FILES.filter(path => path.endsWith('.png'));
  if (region.version !== 1 || region.status !== 'complete' || region.format !== 'terrarium-png'
    || region.region?.zoom !== 14 || Object.keys(region.tiles || {}).length !== tiles.length) {
    throw new Error('Unsupported terrain release region manifest');
  }
  for (const path of tiles) {
    const key = path.replace('regions/earth-spawn/', '');
    const bytes = await read(path, 1024 * 1024);
    const entry = region.tiles[key];
    if (entry?.size !== bytes.length) throw new Error(`Terrain release tile size mismatch: ${key}`);
    verify(bytes, entry.sha256, key);
  }
  await read('ATTRIBUTION.txt', 65536);
  const global = JSON.parse(await read('global/relief-10min.json', 65536));
  if (global.version !== 1 || global.file !== 'relief-10min.airdem'
    || global.width !== 2160 || global.height !== 1080 || global.verticalCrs !== 3855
    || global.sha256 !== '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b') {
    throw new Error('Unsupported global relief release manifest');
  }
  const globalBytes = await read('global/relief-10min.airdem', 10 * 1024 * 1024);
  if (globalBytes.length !== global.bytes) throw new Error('Global relief release size');
  verify(globalBytes, global.sha256, global.file);
  await read('global/provenance.json', 65536);
  await verifyEtopoReleasePack(join(base, 'global/tiles-60s'));
}
