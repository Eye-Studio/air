import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {buildShadowMeshIntervals} from './helpers/shadow-mesh-intervals.mjs';
import {bruteStaticMesh} from './static-mesh-query-gpu.mjs';

export async function run(output){
  const files=unzipSync(await readFile('docs/evidence/regional-sun-shadow-zero-20261113/gpu.zip'));
  const meta=JSON.parse(Buffer.from(files['fixture.json']));
  const floats=name=>{const b=Buffer.from(files[name]);return Float32Array.from({length:b.length/4},(_,i)=>b.readFloatLE(i*4));};
  const vertices=Buffer.from(files['vertices.bin']),rawIndices=Buffer.from(files['indices.bin']);
  const positions=Float32Array.from({length:vertices.length/32*3},(_,i)=>vertices.readFloatLE(Math.floor(i/3)*32+i%3*4));
  const indices=Uint32Array.from({length:rawIndices.length/4},(_,i)=>rawIndices.readUInt32LE(i*4));
  const start=performance.now();
  const map=buildShadowMeshIntervals({mesh:{positions,indices},matrix:Float32Array.from(meta.frame.matrix),resolution:128});
  const buildMilliseconds=performance.now()-start;
  const packet={...meta.packet,data:floats('packet.bin')},rays=floats('rays.bin'),records=[];
  let known=0,unknown=0;
  for(let i=0;i<128;i++){
    const ray=Float32Array.from(rays.subarray(i*8,i*8+8));
    const retainedReference=bruteStaticMesh(packet,ray).t>0?0:1;
    ray[7]=meta.frame.depthRangeMeters;
    const reference=bruteStaticMesh(packet,ray).t>0?0:1;
    const result=map.query(Array.from(ray.subarray(0,3)));
    if(result.known){known++;assert.equal(result.visibility,reference,meta.expected[i].name);}else unknown++;
    records.push({name:meta.expected[i].name,retainedReference,reference,...result});
  }
  const report={passed:known>0,known,unknown,buildMilliseconds,records,metadata:map.metadata,
    scope:'CPU outward intervals for retained triangle mesh only; no GPU/canonical-field/world completeness or FPS acceptance'};
  await writeFile(output,JSON.stringify(report,null,2));
  assert.ok(report.passed,'must classify some actual regional queries');
  return {known,unknown,buildMilliseconds};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv[2]).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});
