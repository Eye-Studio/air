import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {bruteStaticMesh} from '../tools/static-mesh-query-gpu.mjs';
test('real geographic shadow map matches independently replayed CPU triangle rays',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/geographic-sun-shadow-20261113/gpu.zip',import.meta.url)));
  const meta=JSON.parse(Buffer.from(files['fixture.json'])),report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.records.length,130);
  const floats=name=>{const b=Buffer.from(files[name]);return Float32Array.from({length:b.length/4},(_,i)=>b.readFloatLE(i*4));};
  const packet={...meta.packet,data:floats('packet.bin')},rays=floats('rays.bin'),points=floats('positions.bin');
  const raw=Buffer.from(files['result.bin']),vertices=Buffer.from(files['vertices.bin']),indices=Buffer.from(files['indices.bin']);
  assert.equal(vertices.length,289*32);assert.equal(indices.length,512*3*4);
  const drawn=[],queried=[];
  for(let t=0;t<512;t++){
    const triangle=[];
    for(let c=0;c<3;c++){
      const vertex=indices.readUInt32LE((t*3+c)*4);
      for(let k=0;k<3;k++)triangle.push(vertices.readFloatLE(vertex*32+k*4));
    }
    drawn.push(triangle.join(','));
    queried.push(Array.from(packet.data.slice(packet.triangleOffset+t*16,packet.triangleOffset+t*16+9)).join(','));
  }
  assert.deepEqual(drawn.sort(),queried.sort(),'GPU raster and CPU oracle use the same triangle set');
  for(let i=0;i<128;i++){
    const ray=rays.subarray(i*8,i*8+8),truth=bruteStaticMesh(packet,ray);
    assert.deepEqual(Array.from(ray.slice(0,3)),Array.from(points.slice(i*4,i*4+3)));
    assert.equal(raw.readFloatLE(i*8),1);assert.equal(raw.readFloatLE(i*8+4),truth.t>0?0:1);
    assert.equal(meta.expected[i].triangle,truth.triangle);
  }
  for(let i=128;i<130;i++)assert.deepEqual([raw.readFloatLE(i*8),raw.readFloatLE(i*8+4)],[0,1]);
  for(let i=130*8;i<raw.length;i+=4)assert.equal(raw.readFloatLE(i),-7);
  for(const path of ['rhi/static-sun-shadow-pass.mjs','shaders/webgpu/static-sun-shadow.mjs','engine/render/static-sun-shadow-frame.mjs'])
    assert.equal(Buffer.from(files['source-'+path.replaceAll('/','__')]).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
});
