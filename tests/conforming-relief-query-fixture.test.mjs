import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildConformingReliefQueryFixture} from '../tools/helpers/conforming-relief-query-fixture.mjs';
import {createGeographicRasterCamera} from '../tools/helpers/geographic-raster-camera.mjs';
import {bruteStaticMesh} from '../tools/static-mesh-query-gpu.mjs';

test('saved-mesh QA separates camera and upload bases and brackets the former seam',async()=>{
  const fixture=buildConformingReliefQueryFixture();
  assert.equal(fixture.packet.triCount,4666);assert.equal(fixture.renderMeshes.length,1);
  assert.deepEqual(fixture.metadata.queryTarget.formerNeighborPair,[4,8]);
  assert.deepEqual(fixture.metadata.queryTarget.parameter,[.9375,0]);
  assert.deepEqual(fixture.metadata.frame.axes,[[1,0,0],[0,1,0],[0,0,1]]);
  assert.notDeepEqual(fixture.cameraFrame.axes,fixture.metadata.frame.axes);
  const vertex=fixture.metadata.queryTarget.canonicalVertex;
  const p=fixture.renderMeshes[0].positions.subarray(vertex*3,vertex*3+3);
  assert.ok(Math.hypot(...p)<1e-6,'Render-origin offset applied exactly once');
  const camera=await createGeographicRasterCamera(fixture.cameraFrame);
  for(const [x,y]of [[32,32],[32,20],[32,44],[20,32],[44,32]]){
    const i=(y*camera.size+x)*8;
    const hit=bruteStaticMesh(fixture.packet,Array.from(camera.rays.subarray(i,i+8)));
    assert.ok(hit&&hit.t>0&&hit.t<1024,'Sampled QA ray must reach the saved mesh');
  }
  assert.equal(fixture.metadata.restoration.restorationSourceQueries,0);
  assert.equal(fixture.metadata.restoration.gpuCertified,false);
});

test('conforming GPU route requires existing paired ray-plane owner and bounded process',()=>{
  const source=readFileSync(new URL('../tools/geographic-raster-gpu.mjs',import.meta.url),'utf8');
  assert.match(source,/Conforming QA requires the paired ray-plane owner/);
  assert.match(source,/fixture\.cameraFrame \?\? fixture\.frame/);
  const wrapper=readFileSync(new URL('../tools/conforming-relief-raster-gpu.mjs',import.meta.url),'utf8');
  assert.match(wrapper,/deadlineMs:90000/);assert.match(wrapper,/'paired','conforming','ray-plane'/);
});
