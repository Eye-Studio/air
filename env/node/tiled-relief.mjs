import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ETOPO60_SOURCE as source } from '../../engine/terrain/etopo-source.mjs';
import { TILE_BYTES } from '../../engine/terrain/relief-tile.mjs';
import { createTiledRelief } from '../../engine/terrain/tiled-relief.mjs';

export async function loadTiledRelief(root, options = {}) {
  if (root instanceof URL) root = fileURLToPath(root);
  const file = join(root, 'manifest.json');
  if ((await stat(file)).size > 1024 * 1024) throw Error('Relief manifest byte budget');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  if (manifest.version !== 1 || manifest.status !== 'complete'
    || manifest.format !== 'AIRTile1-f32-geographic' || manifest.sourceSha256 !== source.sha256
    || manifest.sourceBytes !== source.bytes || manifest.registration !== source.registration
    || manifest.verticalDatum !== source.verticalDatum || manifest.spacingDegrees !== 1 / 60
    || manifest.verticalCrs !== source.verticalCrs || manifest.horizontalCrs !== source.horizontalCrs
    || manifest.sourceWidth !== source.width || manifest.sourceHeight !== source.height
    || manifest.tileColumns !== 72 || manifest.tileRows !== 36
    || manifest.tileCells !== 300 || manifest.tileSize !== 302 || manifest.haloPixels !== 1
    || Object.keys(manifest.tiles || {}).length !== 2592) throw Error('Relief manifest source/schema/coverage');
  for (let x = 0; x < 72; x++) for (let y = 0; y < 36; y++) {
    const entry = manifest.tiles[`relief60/${x}/${y}`];
    if (!entry || entry.file !== `${x}/${y}.airtile` || entry.bytes !== TILE_BYTES
      || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('Relief manifest geographic entry');
  }
  return createTiledRelief({ ...options, loadTile: async (address, { signal }) => {
    const entry = manifest.tiles[address.key], path = join(root, entry.file);
    if ((await stat(path)).size !== TILE_BYTES) throw Error('Relief tile file size');
    const bytes = await readFile(path, { signal });
    if (bytes.length !== TILE_BYTES || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      throw Error('Relief tile integrity');
    }
    return bytes;
  } });
}
