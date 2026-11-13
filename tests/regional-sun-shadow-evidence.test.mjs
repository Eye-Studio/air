import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {bruteStaticMesh} from '../tools/static-mesh-query-gpu.mjs';

test('regional grazing Sun map rejection retains actual geometry and independent ray witnesses',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/regional-sun-shadow-20261113/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json'])),meta=JSON.parse(Buffer.from(files['fixture.json']));
  assert.equal(report.passed,false);assert.deepEqual(report.errors,[]);
  assert.equal(report.failures.length,65);assert.equal(meta.resolution,1024);assert.equal(meta.offsetMeters,50);
  assert.equal(meta.metadata.sourceCoverageCertified,false);
  const floats=name=>{const b=Buffer.from(files[name]);return Float32Array.from({length:b.length/4},(_,i)=>b.readFloatLE(i*4));};
  const packet={...meta.packet,data:floats('packet.bin')},rays=floats('rays.bin'),raw=Buffer.from(files['result.bin']);
  const vertices=Buffer.from(files['vertices.bin']),indices=Buffer.from(files['indices.bin']);
  assert.equal(vertices.length,2145*32);assert.equal(indices.length,4096*3*4);
  const drawn=[],queried=[];
  for(let t=0;t<4096;t++){
    const triangle=[];
    for(let c=0;c<3;c++){
      const vertex=indices.readUInt32LE((t*3+c)*4);
      for(let k=0;k<3;k++)triangle.push(vertices.readFloatLE(vertex*32+k*4));
    }
    drawn.push(triangle.join(','));
    queried.push(Array.from(packet.data.slice(packet.triangleOffset+t*16,packet.triangleOffset+t*16+9)).join(','));
  }
  assert.deepEqual(drawn.sort(),queried.sort());
  let mismatches=0;
  for(let i=0;i<128;i++){
    const truth=bruteStaticMesh(packet,rays.subarray(i*8,i*8+8));
    const visibility=truth.t>0?0:1;
    assert.equal(meta.expected[i].visibility,visibility);
    assert.equal(raw.readFloatLE(i*8),1);
    if(raw.readFloatLE(i*8+4)!==visibility)mismatches++;
  }
  assert.equal(mismatches,65);
  for(let i=128;i<130;i++)assert.deepEqual([raw.readFloatLE(i*8),raw.readFloatLE(i*8+4)],[0,1]);
  for(let i=130*8;i<raw.length;i+=4)assert.equal(raw.readFloatLE(i),-7);
});
