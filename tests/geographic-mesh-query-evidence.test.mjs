import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createStaticMeshQueryPacket} from '../engine/render/static-mesh-query-packet.mjs';

const zip=readFileSync(new URL('../docs/evidence/geographic-mesh-query-20261113/gpu.zip',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(sha(zip),'a15944828d5527a7318683a1a227f77cca6fa7a6a27e7cac5ae1644c2f533e76');
const files=unzipSync(zip),read=name=>{assert.ok(files[name],name);return Buffer.from(files[name]);};
const json=name=>JSON.parse(read(name));
const array=(name,Type=Float32Array)=>{const b=read(name);return new Type(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));};

test('real coarse DEM capture authenticates sources and identical initial render/query coordinates',()=>{
  const index=json('index.json');assert.deepEqual(Object.keys(files).sort(),[...Object.keys(index.pins),'index.json'].sort());
  for(const[name,pin]of Object.entries(index.pins)){const b=read(name);assert.equal(b.length,pin.bytes);assert.equal(sha(b),pin.sha256);}
  for(const file of ['tools/helpers/geographic-mesh-query-fixture.mjs','engine/render/rebased-static-mesh-query.mjs'])
    assert.equal(read('source-'+file.replaceAll('/','__')).toString().replace(/\r\n/g,'\n'),
      readFileSync(new URL('../'+file,import.meta.url),'utf8').replace(/\r\n/g,'\n'));
  const metadata=json('geographic-metadata.json');
  assert.equal(metadata.sourceSHA256,'28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b');
  assert.equal(metadata.sourceBytes,9331232);assert.deepEqual(metadata.sourceGrid,{width:2160,height:1080});
  assert.equal(metadata.grid.triangleCount,512);assert.equal(metadata.grid.vertexCount,289);
  assert.equal(metadata.maxSampledGridMeshHeightDifferenceMeters,0);
  assert.ok(metadata.maxSampledBaseHeightResidualMeters>0&&metadata.maxSampledBaseHeightResidualMeters<.001);
  const rebuilt=createStaticMeshQueryPacket([{positions:array('geographic-prepared-positions.bin'),
    normals:array('geographic-prepared-normals.bin'),uvs:array('geographic-prepared-uvs.bin'),
    indices:array('geographic-prepared-indices.bin',Uint32Array),materialIndex:0}]);
  assert.deepEqual(rebuilt.data,array('geographic-geometry.bin'));assert.deepEqual(rebuilt.normals,array('geographic-normals.bin'));
  assert.deepEqual(json('errors.json'),[]);
});
test('raw GPU rows preserve metric hits, finite segments, invalid and explicitly unresolved statuses',()=>{
  const report=json('report.json');assert.equal(report.executionPassed,true);assert.equal(report.geographicMeshPrototype,true);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  for(const mode of ['nearest','any','budget']){
    const bytes=read('geographic-'+mode+'.bin');let exhausted=0;
    for(let i=0;i<68;i++){
      const offset=i*64,status=bytes.readFloatLE(offset+44);assert.equal(bytes.readUInt32LE(offset+60),1);
      if(i===67)assert.equal(status,2);
      else if(mode==='budget'){assert.ok(status===0||status===3);if(status===3)exhausted++;}
      else if(i<64){assert.equal(status,1);assert.ok(Math.abs(bytes.readFloatLE(offset)-20)<.001);}
      else assert.equal(status,0);
    }
    if(mode==='budget')assert.equal(exhausted,66);
    for(let offset=68*64;offset<bytes.length;offset+=4)assert.equal(bytes.readUInt32LE(offset),0xdeadbeef);
  }
});
