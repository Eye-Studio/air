import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { loadTiledRelief } from '../env/node/tiled-relief.mjs';
import { ETOPO60_SOURCE as source } from '../engine/terrain/etopo-source.mjs';
import { encodeReliefTile, TILE_BYTES, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

test('Node tile port validates provenance/path/SHA without eagerly loading the whole planet', async () => {
  const root = mkdtempSync(join(tmpdir(),'air-relief-node-'));
  const bytes=encodeReliefTile({x:36,y:18,northPole:100,southPole:-100,
    values:new Float32Array(TILE_SIZE*TILE_SIZE).fill(54)});
  const manifest={version:1,status:'complete',format:'AIRTile1-f32-geographic',
    sourceSha256:source.sha256,sourceBytes:source.bytes,registration:source.registration,
    verticalDatum:source.verticalDatum,spacingDegrees:1/60,verticalCrs:3855,horizontalCrs:4326,
    sourceWidth:21600,sourceHeight:10800,tileColumns:72,tileRows:36,tileCells:300,tileSize:302,
    haloPixels:1,tiles:{}};
  for(let x=0;x<72;x++)for(let y=0;y<36;y++)manifest.tiles[`relief60/${x}/${y}`]={
    file:`${x}/${y}.airtile`,bytes:TILE_BYTES,sha256:'0'.repeat(64)};
  manifest.tiles['relief60/36/18'].sha256=createHash('sha256').update(bytes).digest('hex');
  const save=()=>writeFileSync(join(root,'manifest.json'),JSON.stringify(manifest));
  try{
    mkdirSync(join(root,'36'));writeFileSync(join(root,'36/18.airtile'),bytes);save();
    const runtime=await loadTiledRelief(pathToFileURL(root));
    assert.equal(runtime.stats().reads,0,'lazy source port must not read all2592 payloads');
    assert.equal(await runtime.sampleHeight(0,0),54);
    await assert.rejects(runtime.sampleHeight(30,30),/ENOENT/);runtime.dispose();
    for(const[key,value]of[['sourceSha256','0'.repeat(64)],['verticalDatum','ellipsoid'],
      ['registration','pixel-point'],['spacingDegrees',1],['status','partial']]){
      const original=manifest[key];manifest[key]=value;save();
      await assert.rejects(loadTiledRelief(root),/manifest source\/schema\/coverage/);
      manifest[key]=original;
    }
    const entry=manifest.tiles['relief60/36/18'];entry.file='../escape.airtile';save();
    await assert.rejects(loadTiledRelief(root),/geographic entry/);entry.file='36/18.airtile';save();
    const corrupt=bytes.slice();corrupt[100]^=1;writeFileSync(join(root,entry.file),corrupt);
    const broken=await loadTiledRelief(root);
    await assert.rejects(broken.sampleHeight(0,0),/integrity/);broken.dispose();
  }finally{
    assert.match(relative(tmpdir(),root),/^air-relief-node-[^/\\]+$/);rmSync(root,{recursive:true,force:true});
  }
});
