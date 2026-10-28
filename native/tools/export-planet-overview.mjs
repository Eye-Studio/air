import { webcrypto } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadGlobalRelief } from '../../engine/terrain/planet-relief-stream.mjs';
import { createAssetRootFetch, resolveDefaultAssetRoot } from './earth-terrain-assets.mjs';

/** Verified permanent ETOPO overview only; no network, cooking or regional detail. */
export async function buildPlanetOverviewPacket({
  assetRoot = resolveDefaultAssetRoot(), radius = 6371000,
} = {}) {
  if (!Number.isFinite(radius) || radius < 100000) {
    throw new RangeError('Planet overview radius must be finite and at least 100000 meters');
  }
  const { packet } = await loadGlobalRelief({
    radius, fetch: createAssetRootFetch(assetRoot), crypto: webcrypto,
  });
  return packet;
}

/** CPU oracle for explicit native GPU acceptance; not runtime scene authoring. */
export async function buildPlanetOverviewSamples() {
  const { overview } = await loadGlobalRelief({ radius: 6371000,
    fetch: createAssetRootFetch(resolveDefaultAssetRoot()), crypto: webcrypto });
  return [[0,0],[0,180],[0,-180],[23,0],[46.5,9.5],[28,86.9],[-32.6,-70],
    [90,0],[90,170],[-90,0],[-90,-170],[60,120],[-40,100],[0,-140],[15,40],[-75,30],
    [1,180],[1,-180]]
    .map(([latitude, longitude]) => ({ latitude, longitude,
      height: overview.sampleHeight(latitude, longitude) }));
}

/** Native artifact endianness is explicit, independent of the Node host. */
export function serializePlanetOverviewPacket(packet) {
  if (!(packet instanceof Float32Array)) throw new TypeError('Expected Float32Array overview packet');
  const bytes = new Uint8Array(packet.byteLength);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < packet.length; i++) view.setFloat32(i * 4, packet[i], true);
  return bytes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [output, assetRoot, radius] = process.argv.slice(2);
  if (!output || process.argv.length > 5) {
    throw new Error('Usage: export-planet-overview.mjs <output.bin> [assetRoot] [radiusMeters]');
  }
  const packet = await buildPlanetOverviewPacket({
    assetRoot, ...(radius === undefined ? {} : { radius: Number(radius) }),
  });
  writeFileSync(output, serializePlanetOverviewPacket(packet));
}
