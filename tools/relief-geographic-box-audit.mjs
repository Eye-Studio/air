import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createReliefGeographicBoxProducer} from '../engine/world/relief-geographic-boxes.mjs';
const [field,out]=process.argv.slice(2);assert.ok(field&&out);
await mkdir(out);const bytes=await readFile(field);
assert.equal(bytes.byteLength%4,0);const packet=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
const geometry={bodyRadius:6371000,bodyCenter:[0,-6371000,0],renderOrigin:[0,-3881517.9815081526,5864852.102939712]};
const domain={latitude:[22.5,23.5],longitude:[-.5,.5],rows:8,columns:8};
const started=performance.now(),owner=createReliefGeographicBoxProducer(packet,geometry),preparedMs=performance.now()-started;
const queryStart=performance.now(),result=owner.build(domain),queryMs=performance.now()-queryStart;
await writeFile(join(out,'result.json'),JSON.stringify({geometry,domain,preparedMs,queryMs,result,
  field:{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')},globalMaximum:packet[5],
  scope:'One CPU reference-envelope observation, not shader coverage, GPU speed or full source completeness.'},null,2),{flag:'wx'});
console.log(JSON.stringify({preparedMs,queryMs,boxes:result.boxes.length,maximum:Math.max(...result.boxes.map(b=>b.height[1]))}));
