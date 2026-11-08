import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buildEarthHouseSkyFixture,geometricSkyVisibility} from '../tools/earth-house-sky-fixture.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const root=new URL('../docs/evidence/earth-house-sky-20261109/',import.meta.url);
const read=name=>readFile(new URL(name,root));
const sha=b=>createHash('sha256').update(b).digest('hex');
const reportBytes=await read('report.json'),report=JSON.parse(reportBytes);
assert.equal(sha(reportBytes),'25955f550940ff450285e51b7d751f5261ceed6f85a4a1a51d09466cc999a831');
const fixture=JSON.parse(await read('fixture.json'));

test('historical time-tick house sky receipt authenticates functions and raw packets; not serial GPU requalification',async()=>{
 assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
 assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
 for(const [name,pin]of Object.entries(report.pins)){
  assert.match(name,/^[a-zA-Z0-9_.-]+$/);const bytes=await read(name);
  assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
 }
 const h=await loadRayTransport('glass'),canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{...report.params,renderSampleTick:false});
 assert.equal((await read('canonical.wgsl')).toString(),canonical);
 const executed=(await read('executed.wgsl')).toString(),selector=h.window.EngineWgslModuleSelector;
 for(const name of ['intersectBox','intersectSphere','getDiffuseSkyColorAt','integrateAtmosphereSegmentAt','heightAboveGravityBody'])
  assert.equal(selector.functionRange(executed,name).text,selector.functionRange(canonical,name).text,name);
});

test('retained geometry and receivers regenerate from real DEM with no player proxy caster',async()=>{
 const actual=await buildEarthHouseSkyFixture({directionCount:1024});
 for(const key of ['geometry','render_origin','samples','directions','terrain','layout','provenance'])
  assert.deepEqual(fixture[key],JSON.parse(JSON.stringify(actual[key])),key);
 assert.equal(fixture.player_index,-1);assert.equal(fixture.provenance.playerCollisionSphereExcluded,true);
 const packet=await read('binding0.bin');assert.equal(packet.length,512);
 for(let i=0;i<3;i++)assert.equal(packet.readFloatLE((56+i)*4),Math.fround(-actual.render_origin[i]));
 assert.equal(packet.readFloatLE(59*4),Math.fround(Math.hypot(...actual.render_origin)-actual.geometry.body_radius));
 assert.equal(packet.readFloatLE(89*4),actual.geometry.body_radius);
 const boxes=await read('binding6.bin');assert.equal(boxes.length,actual.geometry.boxes.length*96);
 actual.geometry.boxes.forEach((b,i)=>{
  const expected=[...b.center,b.half[0],...b.axis_x,b.half[1],...b.axis_y,b.half[2],...b.axis_z,0,...b.color,b.roughness,0,0,0,0];
  expected.forEach((value,j)=>assert.equal(boxes.readFloatLE(i*96+j*4),Math.fround(value)));
 });
});

test('all GPU rays match independent CPU occlusion and recover nonzero doorway sky',async()=>{
 const bytes=await read('results.bin'),rays=await read('rays.bin');
 assert.equal(bytes.length,3072*32);assert.equal(rays.length,3072*32);
 const sums=fixture.samples.map(s=>({name:s.name,count:0,cosineVisibility:0,unitAlbedoDiffuseRadiance:[0,0,0],unoccludedDiffuseRadiance:[0,0,0]}));
 fixture.rays.forEach((ray,i)=>{
  const row=Array.from({length:8},(_,j)=>bytes.readFloatLE(i*32+j*4));
  assert.deepEqual(row,report.rows[i]);assert.ok(row.every(Number.isFinite));
  assert.equal(row[3],Number(geometricSkyVisibility(fixture.geometry,ray.position,ray.direction)));
  for(let k=0;k<3;k++){
   assert.equal(rays.readFloatLE(i*32+k*4),Math.fround(ray.position[k]));
   assert.equal(rays.readFloatLE(i*32+16+k*4),Math.fround(ray.direction[k]));
   assert.equal(row[k],row[k+4]*row[3]);
  }
  const sum=sums[ray.sample_index];sum.count++;sum.cosineVisibility+=row[3]*ray.weight;
  for(let k=0;k<3;k++){sum.unitAlbedoDiffuseRadiance[k]+=row[k]*ray.weight;sum.unoccludedDiffuseRadiance[k]+=row[k+4]*ray.weight;}
 });
 assert.deepEqual(sums,report.samples);assert.deepEqual(report.mismatches,[]);
 assert.ok(sums[0].cosineVisibility>sums[1].cosineVisibility*4);
 assert.ok(sums[2].cosineVisibility>sums[0].cosineVisibility);
 for(const s of sums)assert.ok(s.unitAlbedoDiffuseRadiance.every(v=>v>0));
});
