// Permanent detail seeds; the existing global NASA day map remains the overview.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { imageryTileAt, imageryTileUrl, SOURCE_METADATA } from '../engine/world/planet-surface-source.mjs';
import { imageryWindowAt } from '../engine/world/planet-imagery-window.mjs';
import { downloadImageryFragments, curlImageryFetch } from './imagery-fragments.mjs';

const root=resolve(import.meta.dirname,'../assets/world/imagery/nasa-blue-marble');
await mkdir(root,{recursive:true});
let previous={};
try { previous=JSON.parse(await readFile(resolve(root,'manifest.json'),'utf8')); } catch(error) { if(error.code!=='ENOENT')throw error; }
const plans=new Map();
const fragmentArgument=process.argv.find(value=>value.startsWith('--fragment-size='));
const fragmentSize=fragmentArgument?Number(fragmentArgument.slice('--fragment-size='.length)):null;
const curlTransport=process.argv.includes('--transport=curl');
if(curlTransport&&fragmentSize===null)throw Error('Curl transport requires explicit --fragment-size');
const windowArgument=process.argv.find(value=>value.startsWith('--window='));
if(windowArgument||process.argv.includes('--spawn-window')) {
  const fields=windowArgument?windowArgument.slice('--window='.length).split(','):['23','0'];
  if(fields.some(field=>!field.trim()))throw Error('Expected --window=LAT,LON');
  const coordinates=fields.map(Number);
  if(coordinates.length!==2)throw Error('Expected --window=LAT,LON');
  for(const {tile} of imageryWindowAt(...coordinates,7).tiles)plans.set(tile.key,tile);
} else {
  for(const [lat,lon] of [[23,0],[46.5,9.5],[-32.6,-70],[28,86.9]]) {
    const tile=imageryTileAt(lat,lon,7);plans.set(tile.key,tile);
  }
}
const manifest={version:1,source:SOURCE_METADATA.imagery,requestedTiles:[...plans.keys()],tiles:{...previous.tiles}};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const queue=[...plans.values()];let count=0;
let checkpoint=Promise.resolve();
function saveManifest() {
  const snapshot=JSON.stringify({...manifest,status:[...plans.keys()].every(key=>manifest.tiles[key])?'complete':'partial',
    tiles:Object.fromEntries(Object.entries(manifest.tiles).sort(([a],[b])=>a.localeCompare(b)))},null,2);
  checkpoint=checkpoint.then(()=>writeFile(resolve(root,'manifest.json'),`${snapshot}\n`));
  return checkpoint;
}
async function worker() {
  while(queue.length) {
    const tile=queue.shift(),file=`${tile.zoom}/${tile.x}/${tile.y}.jpg`,path=resolve(root,file);
    let bytes,derivation;
    try { const saved=await readFile(path);if(sha(saved)===previous.tiles?.[tile.key]?.sha256){bytes=saved;derivation=previous.tiles[tile.key].derivation;} }catch(error){if(error.code!=='ENOENT')throw error;}
    if(!bytes && fragmentSize!==null) {
      bytes=await downloadImageryFragments(tile,{size:fragmentSize,
        ...(curlTransport?{fetch:curlImageryFetch}:{}),
        onProgress(done,total){if(done%16===0)console.log(`${tile.key} fragments ${done}/${total}`);}});
      derivation={method:'geographic-WMS-fragment-mosaic',fragmentSize,jpegQuality:95,
        sourceEndpoint:'https://gibs-a.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi'};
      await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes);
    }
    if(!bytes) {
      const response=await fetch(imageryTileUrl(tile),{signal:AbortSignal.timeout(30000)});
      if(!response.ok||!response.headers.get('content-type')?.startsWith('image/jpeg'))throw Error(`Imagery ${tile.key}: HTTP ${response.status}`);
      const reader=response.body.getReader(),parts=[];let size=0;
      try {for(;;){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>2*1024*1024||parts.length>=4096)throw Error('Imagery download budget');parts.push(value);}}
      catch(error){await reader.cancel(error);throw error;}finally{reader.releaseLock();}
      bytes=Buffer.concat(parts);
      if(bytes[0]!==255||bytes[1]!==216)throw Error(`Invalid JPEG ${tile.key}`);
      await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes);
    }
    manifest.tiles[tile.key]={file,bytes:bytes.length,sha256:sha(bytes),bounds:tile.bounds,
      ...(derivation?{derivation}:{})};
    await saveManifest();
    console.log(`${++count}/${plans.size} ${tile.key} ${bytes.length} bytes`);
  }
}
const results=await Promise.allSettled([worker(),worker()]);
await checkpoint;
const errors=results.filter(result=>result.status==='rejected');
if(errors.length)throw new AggregateError(errors.map(result=>result.reason),'Imagery pack incomplete; verified completed tiles retained');
console.log(`Permanent NASA pack ready: ${plans.size} tiles`);
