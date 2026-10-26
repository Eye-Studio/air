import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fromFile } from 'geotiff';
import { decodeReliefTile, TILE_SIZE, TILE_BYTES } from '../engine/terrain/relief-tile.mjs';
import { loadTiledRelief } from '../env/node/tiled-relief.mjs';
import { ETOPO60_SOURCE } from '../engine/terrain/etopo-source.mjs';
import { createReadStream } from 'node:fs';

const arg = prefix => process.argv.find(v => v.startsWith(prefix))?.slice(prefix.length);
const root = resolve(arg('--root=') || 'assets/world/terrain/global/tiles-60s');
const source = arg('--source=');
if (!source) throw Error('Expected --source=pinned/ETOPO.tif');
const sourceDigest=createHash('sha256');
for await(const chunk of createReadStream(resolve(source)))sourceDigest.update(chunk);
if((await stat(resolve(source))).size!==ETOPO60_SOURCE.bytes
  ||sourceDigest.digest('hex')!==ETOPO60_SOURCE.sha256)throw Error('Pinned independent GeoTIFF integrity');
const manifestBytes = await readFile(join(root, 'manifest.json'));
const manifest = JSON.parse(manifestBytes);
const runtime = await loadTiledRelief(root, { maxResident: 4 });
let files = 0, bytes = 0, edgeChecks = 0;
for (let y = 0; y < 36; y++) for (let x = 0; x < 72; x++) {
  const entry = manifest.tiles[`relief60/${x}/${y}`], path = join(root, entry.file);
  if ((await stat(path)).size !== TILE_BYTES) throw Error(`Bad tile length ${entry.file}`);
  const data = await readFile(path);
  if (createHash('sha256').update(data).digest('hex') !== entry.sha256) throw Error(`Tile SHA ${entry.file}`);
  const tile = decodeReliefTile(data);
  if (tile.x !== x || tile.y !== y) throw Error(`Tile address ${entry.file}`);
  const current = new DataView(data.buffer, data.byteOffset);
  const eastBytes = await readFile(join(root, `${(x + 1) % 72}/${y}.airtile`));
  const east = new DataView(eastBytes.buffer, eastBytes.byteOffset);
  const southBytes = y < 35 ? await readFile(join(root, `${x}/${y + 1}.airtile`)) : null;
  const south = southBytes && new DataView(southBytes.buffer, southBytes.byteOffset);
  for (let k = 0; k < TILE_SIZE; k++) for (let h = 0; h < 2; h++) {
    if (current.getUint32(32 + (k * TILE_SIZE + 300 + h) * 4, true)
      !== east.getUint32(32 + (k * TILE_SIZE + h) * 4, true)) throw Error('Longitude halo mismatch');
    if (south && current.getUint32(32 + ((300 + h) * TILE_SIZE + k) * 4, true)
      !== south.getUint32(32 + (h * TILE_SIZE + k) * 4, true)) throw Error('Latitude halo mismatch');
    edgeChecks += south ? 2 : 1;
  }
  files++; bytes += data.length;
}
const tiff = await fromFile(resolve(source));
let maxSourceError = 0;
try {
  const image = await tiff.getImage();
  const probes = [[46.5,9.5],[28,86.9],[23,0],[-32.6,-70],[0,179.999],[0,-180],
    [89.999,30],[-89.999,-10],[90,0],[-90,120],[45,10],[-45,-120],[0,0]];
  const pole = async y => (await image.readRasters({window:[0,y,21600,y+1],interleave:true}))
    .reduce((sum,value)=>sum+value/21600,0);
  const north = Math.fround(await pole(0)), south = Math.fround(await pole(10799));
  for (const [lat,lon] of probes) {
    const gx = (((lon % 360) + 540) % 360 - 180 + 180) / 360 * 21600 - .5;
    const rawY = (90-lat)/180*10800-.5, gy = Math.max(0,Math.min(10799,rawY));
    const ix=Math.floor(gx),iy=Math.floor(gy),fx=gx-ix,fy=gy-iy;
    async function cell(x,y){x=(x+21600)%21600;y=Math.min(10799,y);
      return (await image.readRasters({window:[x,y,x+1,y+1],interleave:true}))[0];}
    const row0=(await cell(ix,iy))*(1-fx)+(await cell(ix+1,iy))*fx;
    const row1=(await cell(ix,Math.min(10799,iy+1)))*(1-fx)+(await cell(ix+1,Math.min(10799,iy+1)))*fx;
    const expected=rawY<0?north+(row0-north)*(rawY+.5)*2:rawY>10799?south+(row0-south)*(10799.5-rawY)*2:row0*(1-fy)+row1*fy;
    const actual=await runtime.sampleHeight(lat,lon);
    maxSourceError=Math.max(maxSourceError,Math.abs(expected-actual));
    if(Math.abs(expected-actual)>1e-6)throw Error(`Source delta at${lat},${lon}`);
  }
  console.log(JSON.stringify({status:'PASS',files,bytes,edgeChecks,sourceProbes:probes.length,
    maxSourceError,manifestSha256:createHash('sha256').update(manifestBytes).digest('hex'),
    residency:runtime.stats(),scope:'All file SHA/headers/bit-exact halos and independent GeoTIFF probes; NOT GPU/game acceptance'},null,2));
} finally { await tiff.close(); runtime.dispose(); }
