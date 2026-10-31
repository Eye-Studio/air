import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSourceAlignedMeshCases } from '../tools/source-aligned-mesh-fixture.mjs';

function input() {
  const width=65,height=65,samples=new Float32Array(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++)samples[y*width+x]=100+x*.5-y*.25;
  const pointMetadata={width,height,origin:[12,20],step:[.0001,-.0001],grid:'PixelIsPoint',horizontalCrs:4326,verticalCrs:3855};
  return { pointMetadata,pointField:{width,height,blendCells:1,coordinate:()=>[32.25,32.75],
    copySamples:()=>samples.slice(),sample:()=>({weight:1})},relief:{sampleHeight:()=>108},
    source:{radius:6371000,latitude:19.996725,longitude:12.003225,packetSha256:'a'.repeat(64),pointSha256:'b'.repeat(64)} };
}
test('source-aligned fixture freezes real error limits, buffer provenance and independent pure-point domains',async()=>{
  const a=await buildSourceAlignedMeshCases(input()),b=await buildSourceAlignedMeshCases(input());
  assert.equal(a.fixture.source.geometryMethod,'source-aligned-error-fan-v1');
  assert.deepEqual(a.fixture.cases.map(c=>c.maxRadialError),[.02,.5]);
  assert.equal(a.fixture.gates.p95RasterMs,2);
  for(let i=0;i<2;i++){
    const spec=a.fixture.cases[i],mesh=a.meshes[i];
    assert.equal(spec.positions.sha256,b.fixture.cases[i].positions.sha256);
    assert.equal(spec.indices.sha256,b.fixture.cases[i].indices.sha256);
    assert.equal(mesh.generation,a.fixture.source.packetSha256);
    assert.ok(mesh.boundedPositionErrorMeters<=spec.positionErrorMeters);
    assert.equal(spec.triangles,mesh.indices.length/3);
    assert.equal(spec.positions.bytes,mesh.positions.byteLength);
    assert.equal(spec.indices.bytes,mesh.indices.byteLength);
    assert.ok(spec.rectangle.x0>1&&spec.rectangle.x1<63);
  }
});
test('fixture rejects blend support and weight disagreement rather than certifying composed terrain',async()=>{
  const border=input();border.pointField.coordinate=()=>[17,32];
  await assert.rejects(buildSourceAlignedMeshCases(border),/pure-point support/);
  const weight=input();weight.pointField.sample=()=>({weight:.999});
  await assert.rejects(buildSourceAlignedMeshCases(weight),/point-weight witness/);
});
