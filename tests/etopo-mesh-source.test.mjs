import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { loadTiledRelief } from '../env/node/tiled-relief.mjs';

const root = new URL('../assets/world/terrain/global/tiles-60s/', import.meta.url);
test('actual whole-planet60s assets build local meshes with real Jolt support at distant sites',
  { skip: !existsSync(new URL('manifest.json',root)) && 'Permanent global60s pack not present' }, async () => {
  const c = vm.createContext({ window:{},Math,setTimeout });
  for(const file of ['world','terrain/height-grid','terrain/runtime-patch','terrain/regional-stream',
    'physics/water-terrain','physics/jolt-body'])vm.runInContext(
      readFileSync(new URL(`../engine/${file}.js`,import.meta.url),'utf8'),c);
  const a=c.window,body={radius:6371000,center:{x:1e12,y:0,z:-1e12}};
  const relief=await loadTiledRelief(root,{maxResident:4});
  const Jolt=await(await import('jolt-physics')).default();
  try{
    for(const[lat,lon]of[[46.5,9.5],[28,86.9],[90,0],[-90,0],[0,179.999]]){
      const h=a.EngineTerrainHeightGrid;
      const factory=await h.createGeographicPatchAsync({world:a.EngineWorld,body,lat,lon,
        halfExtent:64,spacing:16,verticalDatum:h.EGM2008_VERTICAL_DATUM,
        sampleHeight:(phi,lambda,signal)=>relief.sampleHeight(phi,lambda,{signal})});
      const encoded=h.encodeMeshBinary(factory.mesh);
      const patch=a.EngineTerrainRuntimePatch.load(a.EngineTerrainRegionalStream.buildManifest(
        factory,encoded,body,h),encoded.buffer,{heightGrid:h});
      const surface=patch.localToWorld({x:0,y:0,z:0}),up=patch.frame.up;
      const player={pos:Object.fromEntries(['x','y','z'].map(k=>[k,surface[k]+up[k]])),
        vel:{x:0,y:0,z:0},radius:.4,mass:80,restitution:0,friction:.9};
      const adapter=a.EngineJoltBody.createJoltBodyAdapter(Jolt);
      const args={player,spheres:[player],sceneObjects:[],playerIndex:0,playerUp:up,
        bodyCenter:body.center,bodyRadius:body.radius,terrainPatch:patch,dt:1/120,g:9.81};
      try{
        for(let i=0;i<120;i++)assert.equal(adapter.stepBody(args).terrainOwned,true);
        const sample=patch.queryWorld(player.pos);
        const gap=['x','y','z'].reduce((sum,k)=>sum+(player.pos[k]-sample.point[k])*sample.normal[k],0)-player.radius;
        assert.ok(Math.abs(gap)<.008,`real60s contact gap ${gap} at ${lat},${lon}`);
        assert.ok(Math.abs(patch.anchor.height-await relief.sampleHeight(lat,lon))<1e-7);
        assert.ok(relief.stats().resident<=4);
      }finally{adapter.destroy();}
    }
  }finally{relief.dispose();}
});
