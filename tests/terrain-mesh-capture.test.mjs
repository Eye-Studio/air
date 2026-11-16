import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeTerrainMeshes as encode,decodeTerrainMeshes as decode,terrainMeshSHA256 as sha,TERRAIN_CAPTURE_MAX_BYTES}
  from '../tools/terrain-mesh-capture.mjs';
import {terrainMeshFixture as fixture} from './helpers/terrain-mesh-fixture.mjs';

test('owned LE streams round-trip every array/frame/identity using actual producer metadata shape',()=>{
  const input=fixture(),{binary,manifest}=encode(input);
  assert.notEqual(input.tiles[0].tile.metadata.gpuCertified,true);
  assert.equal(TERRAIN_CAPTURE_MAX_BYTES,64*1024*1024);assert.ok(binary.byteLength<TERRAIN_CAPTURE_MAX_BYTES);
  const decoded=decode(binary,manifest);assert.deepEqual(decoded.report,input.report);
  assert.equal(manifest.binarySHA256,sha(binary));assert.equal(manifest.sourceAuthenticityProven,false);
  for(let i=0;i<16;i++){
    const a=input.tiles[i],b=decoded.tiles[i];assert.deepEqual(a,b);
    for(const name of ['positions','normals','uvs','indices'])assert.notEqual(a.tile.mesh[name].buffer,b.tile.mesh[name].buffer);
  }
  const s=manifest.tiles[0].streams.positions;
  assert.equal(new DataView(binary.buffer).getFloat64(s.offset+24,true),1);
  const saved=decoded.tiles[0].tile.mesh.positions.slice();input.tiles[0].tile.mesh.positions.fill(99);binary.fill(0);
  assert.deepEqual(decoded.tiles[0].tile.mesh.positions,saved);assert.ok(Object.isFrozen(manifest.report.rows));
});

test('producer metadata may omit gpuCertified without weakening explicit report false flags',()=>{
  const input=fixture();for(const entry of input.tiles){delete entry.tile.metadata.gpuCertified;delete input.report.rows[entry.index].tile.metadata.gpuCertified;}
  const capture=encode(input);assert.equal(decode(capture.binary,capture.manifest).tiles[0].tile.metadata.gpuCertified,undefined);
  input.report.gpuCertified=undefined;assert.throws(()=>encode(input),/qualification/);
});

test('hash, catalog, type, offset, count, overlap and trailing byte corruption fail closed',()=>{
  const {binary,manifest}=encode(fixture());
  const corrupt=binary.slice();corrupt[0]^=1;assert.throws(()=>decode(corrupt,manifest),/hash/);
  for(const mutate of [m=>{m.tiles[0].streams.normals.offset=0;},m=>{m.tiles[0].streams.indices.type='f32';},
    m=>{m.tiles[0].streams.positions.length++;},m=>{m.tiles[0].streams.positions.sha256='0'.repeat(64);},
    m=>{m.tiles[0].metadata.vertexCount=65537;},m=>{m.tiles[0].streams.extra={};},m=>{m.byteOrder='big-endian';}]){
    const m=structuredClone(manifest);mutate(m);assert.throws(()=>decode(binary,m));
  }
  const tail=new Uint8Array(binary.length+1);tail.set(binary);const m=structuredClone(manifest);
  m.binaryByteLength=tail.length;m.binarySHA256=sha(tail);assert.throws(()=>decode(tail,m),/trailing/);
});

test('valid hashes cannot hide an invalid index or forged qualification/identity ledger',()=>{
  const {binary,manifest}=encode(fixture()),bad=binary.slice(),m=structuredClone(manifest),s=m.tiles[0].streams.indices;
  new DataView(bad.buffer).setUint32(s.offset,99999,true);s.sha256=sha(bad.subarray(s.offset,s.offset+s.byteLength));m.binarySHA256=sha(bad);
  assert.throws(()=>decode(bad,m),/index stream/);
  for(const change of [x=>{x.report.gpuCertified=true;},x=>{x.report.totalSampleCalls=1;},
    x=>{x.tiles[0].errorPolicyKey='foreign';},x=>{x.tiles[0].tile.metadata.gpuCertified=true;},
    x=>{x.tiles[0].tile.parameterCoordinates[0]=NaN;},x=>{x.tiles[0].tile.mesh.indices=new Uint16Array(6);}]){
    const x=fixture();change(x);assert.throws(()=>encode(x));
  }
});

test('metadata strings and JSON depth are bounded before serialization',()=>{
  const x=fixture();x.report.extra='x'.repeat(4*1024*1024+1);assert.throws(()=>encode(x),/strings/);
  const y=fixture();y.report.extra={};let p=y.report.extra;for(let i=0;i<40;i++){p.next={};p=p.next;}
  assert.throws(()=>encode(y),/bounded JSON/);
});
