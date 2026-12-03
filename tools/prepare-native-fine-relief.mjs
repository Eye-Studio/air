import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { loadGlobalRelief } from '../engine/terrain/planet-relief-stream.mjs';
import { ETOPO60_PACK } from '../engine/terrain/etopo-source.mjs';

const HEADER_WORDS = 16;
const prefix = '/assets/world/terrain/global/';
const digest = value => createHash('sha256').update(value).digest('hex');
function littleEndian(words) {
  const buffer = Buffer.alloc(words.length * 4);
  for (let i = 0; i < words.length; i++) buffer.writeFloatLE(words[i], i * 4);
  return buffer;
}

export async function prepareNativeFineRelief({ overview, tiles, lat, lon, radius }) {
  const fetch = async (url, { signal } = {}) => {
    if (typeof url !== 'string' || !url.startsWith(prefix)) throw Error('Unexpected relief URL');
    const key = url.slice(prefix.length);
    let path;
    if (key === 'relief-10min.airdem') path = overview;
    else if (key === 'tiles-60s/manifest.json') path = join(tiles, 'manifest.json');
    else if (/^tiles-60s\/\d{1,2}\/\d{1,2}\.airtile$/.test(key)) path = join(tiles, key.slice('tiles-60s/'.length));
    else throw Error('Unexpected relief file');
    const size = (await stat(path)).size;
    return new Response(Readable.toWeb(createReadStream(path, { signal })),
      { headers: { 'content-length': String(size) } });
  };
  const { relief, packet, overview: parent } = await loadGlobalRelief({ fetch, radius, detail: { lat, lon } });
  if (!relief.detail) throw Error('Site has no admitted fine window');
  const parentWords = parent.gpuPacket(radius);
  const { x, y, size } = relief.detail;
  if (packet[9] !== parentWords.length || packet.length !== parentWords.length + size * size) {
    throw Error('Unexpected fine relief packet layout');
  }
  const header = littleEndian(packet.subarray(0, HEADER_WORDS));
  const append = littleEndian(packet.subarray(parentWords.length));
  const payload = Buffer.concat([header, append]);
  return { payload, manifest: {
    schemaVersion: 1, bodyRadius: radius, x, y, size,
    parentWords: parentWords.length, parentSha256: digest(littleEndian(parentWords)),
    tilePackManifestSha256: ETOPO60_PACK.manifestSha256,
    bytes: payload.length, sha256: digest(payload)
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [overview, tiles, out, lat, lon, radius, ...rest] = process.argv.slice(2);
  if (!overview || !tiles || !out || !lat || !lon || !radius || rest.length
      || !Number.isFinite(Number(radius)) || Number(radius) <= 0) {
    throw Error('Usage: node tools/prepare-native-fine-relief.mjs OVERVIEW TILES NEW_OUT LAT LON RADIUS');
  }
  const { payload, manifest } = await prepareNativeFineRelief({
    overview, tiles, lat: Number(lat), lon: Number(lon), radius: Number(radius)
  });
  await mkdir(out);
  await writeFile(join(out, 'window.bin'), payload, { flag: 'wx' });
  await writeFile(join(out, 'window.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(manifest));
}
