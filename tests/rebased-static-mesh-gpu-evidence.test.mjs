import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createStaticMeshQueryPacket,validateStaticMeshQueryPacket} from '../engine/render/static-mesh-query-packet.mjs';

const zip=readFileSync(new URL('../docs/evidence/rebased-mesh-query-v2-20261113/gpu.zip',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(zip),'a44ab5925e6d9d3f6ce213f862eb7faaad9b3d714cc9cb9f14c9a73459ac87af');
const files=unzipSync(zip),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
const json=name=>JSON.parse(read(name));
const floats=name=>{const b=read(name);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));};

test('actual rebased capture authenticates every executed source and raw artifact',()=>{
  const index=json('index.json');assert.deepEqual(Object.keys(files).sort(),[...Object.keys(index.pins),'index.json'].sort());
  for(const[name,pin]of Object.entries(index.pins)){const b=read(name);assert.equal(b.length,pin.bytes);assert.equal(sha(b),pin.sha256);}
  assert.equal(read('source-engine__render__rebased-static-mesh-query.mjs').toString().replace(/\r\n/g,'\n'),
    readFileSync(new URL('../engine/render/rebased-static-mesh-query.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n'));
  const report=json('report.json');assert.equal(report.executionPassed,true);assert.equal(report.rebasedMeshPrototype,true);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  assert.match(report.scope,/No forest dispatch, canonical scalar-relief equivalence/);assert.deepEqual(json('errors.json'),[]);
  const fixture=json('rebased-fixture.json');
  validateStaticMeshQueryPacket({...fixture,data:floats('rebased-geometry.bin'),normals:floats('rebased-normals.bin')});
  const indices=read('rebased-prepared-indices.bin');
  const rebuilt=createStaticMeshQueryPacket([{positions:floats('rebased-prepared-positions.bin'),
    normals:floats('rebased-prepared-normals.bin'),uvs:floats('rebased-prepared-uvs.bin'),
    indices:new Uint32Array(indices.buffer.slice(indices.byteOffset,indices.byteOffset+indices.byteLength)),materialIndex:23}]);
  assert.deepEqual(rebuilt.data,floats('rebased-geometry.bin'));assert.deepEqual(rebuilt.normals,floats('rebased-normals.bin'));
  const source=json('rebased-source.json');assert.deepEqual(source.anchor,[1e12,-1e12,1e12]);
  assert.deepEqual(source.anchor,source.queryOrigin);assert.deepEqual(source.axes,[[0,0,-1],[0,1,0],[1,0,0]]);
});
test('GPU distances retain authored centimetre plane and exhausted queries never become clear',()=>{
  for(const mode of ['nearest','any','budget']){
    const bytes=read('rebased-'+mode+'.bin');
    for(let i=0;i<6;i++){
      const offset=i*64,status=bytes.readFloatLE(offset+44);
      assert.equal(bytes.readUInt32LE(offset+60),1);
      assert.equal(status,i===5?2:i>=2?0:mode==='budget'?3:1);
      if(i<2&&mode!=='budget'){
        assert.ok(Math.abs(bytes.readFloatLE(offset)-(i===0?3.7125:4.0125))<1e-5);
        assert.equal(bytes.readFloatLE(offset+28),23);
      }
    }
    for(let offset=6*64;offset<bytes.length;offset+=4)assert.equal(bytes.readUInt32LE(offset),0xdeadbeef);
  }
});
