import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync,copyFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {buildEarthScenePacket} from '../native/tools/export-earth-scene.mjs';
import {resolveDefaultAssetRoot,resolveAssetRootPath,createAssetRootFetch,loadEarthSpawnPatch} from '../native/tools/earth-terrain-assets.mjs';
const root=resolveDefaultAssetRoot(),manifestPath=join(root,'assets/world/terrain/patches/earth-spawn-z14.json');
const manifest=JSON.parse(readFileSync(manifestPath)),meshPath=join(root,'assets/world/terrain/patches',manifest.mesh.file);
const hash=path=>createHash('sha256').update(readFileSync(path)).digest('hex');

test('actual shared DEM feeds Earth geometry, GPU lattice, player and Rocket with unchanged assets',async()=>{
  const before=[hash(manifestPath),hash(meshPath)];assert.equal(before[1],manifest.meshSha256);
  const packet=await buildEarthScenePacket();
  assert.deepEqual(Object.keys(packet),['schema_version','geometry','render_origin','player_center','terrain','rocket']);
  assert.equal(packet.schema_version,1);assert.equal(packet.geometry.schema_version,2);
  assert.equal(packet.geometry.spheres.length,31);assert.equal(packet.geometry.boxes.length,13);
  assert.equal(packet.terrain[0],1);assert.equal(packet.terrain[1],1);
  assert.equal(packet.terrain.length,32+(packet.terrain[2]+1)**2);
  assert.equal(packet.terrain[3],8);assert.ok(packet.terrain.every(Number.isFinite));
  const height=Math.hypot(...packet.rocket.state.slice(0,3))-packet.rocket.body[0];
  assert.ok(Math.abs(height-363.8205928672105)<1e-7,'real DEM reference, not 25m sphere');
  assert.ok(Math.hypot(...packet.render_origin)-packet.rocket.body[0]>300);
  assert.deepEqual(await buildEarthScenePacket(),packet,'same asset/seed must reproduce exact snapshot');
  assert.deepEqual([hash(manifestPath),hash(meshPath)],before);
});

test('Earth asset port rejects remote/traversing/oversized requests and missing assets never fall back',async()=>{
  for(const url of ['https://example.com/data','//example.com/a','../outside','/assets/../../outside','C:\\outside']){
    assert.throws(()=>resolveAssetRootPath(root,url));
  }
  const fetcher=createAssetRootFetch(root,{maxBytes:1});
  await assert.rejects(()=>fetcher('/assets/world/terrain/patches/earth-spawn-z14.json'),/bound/);
  const dir=mkdtempSync(join(tmpdir(),'air-earth-dem-'));
  try {
    await assert.rejects(()=>buildEarthScenePacket({assetRoot:dir}),/404/);
    const sub=join(dir,'assets/world/terrain/patches');mkdirSync(sub,{recursive:true});
    copyFileSync(meshPath,join(sub,manifest.mesh.file));
    writeFileSync(join(sub,'earth-spawn-z14.json'),JSON.stringify({...manifest,meshSha256:'0'.repeat(64)}));
    await assert.rejects(()=>loadEarthSpawnPatch({assetRoot:dir}),/SHA-256 mismatch/);
  }finally{assert.match(relative(tmpdir(),dir),/^air-earth-dem-[^/\\]+$/);rmSync(dir,{recursive:true,force:true});}
});
