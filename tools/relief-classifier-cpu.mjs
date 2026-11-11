import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {buildComposedReliefEnvelope} from '../engine/world/composed-relief-envelope.mjs';
import {classifyEnvelopeRay} from '../engine/world/envelope-ray-classifier.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n)),u=await read('query-uniforms-sun-0-horizon.bin'),records=await read('query-samples-sun-0-horizon.bin'),field=await read('global-relief.bin');
  const packet=new Float32Array(field.buffer.slice(field.byteOffset,field.byteOffset+field.length)),model=buildComposedReliefEnvelope(packet),vec=at=>[0,4,8].map(k=>u.readFloatLE(at+k));
  const shared={cameraPosition:vec(16),bodyCenter:vec(224),bodyRadius:u.readFloatLE(356),cameraHeight:u.readFloatLE(236)};
  const policy={maxQueries:128,minSpan:.25,maxDepth:32},inputs=[],results=[];
  for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)
    inputs.push({name:`ray${i/128}`,...shared,origin:[0,4,8].map(k=>records.readFloatLE(i+k)),direction:[16,20,24].map(k=>records.readFloatLE(i+k)),
      requestedMinT:records.readFloatLE(i+12),requestedMaxT:records.readFloatLE(i+28),t0:records.readFloatLE(i+32),t1:records.readFloatLE(i+36)});
  assert.equal(inputs.length,273);
  for(const v of inputs)assert.ok(v.requestedMinT<=v.t0&&v.t0<=v.t1&&v.t1<=v.requestedMaxT);
  const first=inputs[0],radial=shared.cameraPosition.map((v,i)=>v-shared.bodyCenter[i]),length=Math.hypot(...radial),up=radial.map(v=>v/length);
  const outside=first.origin.map((v,i)=>Math.fround(v+up[i]*20000)),inside=first.origin.map((v,i)=>Math.fround(v-up[i]*10000));
  inputs.push({...shared,name:'inside-control',origin:inside,direction:[0,0,0],t0:0,t1:1},
    {...shared,name:'outside-control',origin:outside,direction:[0,0,0],t0:0,t1:1},
    {...shared,name:'crossing-control',origin:outside,direction:up.map(v=>Math.fround(-v)),t0:0,t1:30000});
  const started=performance.now();
  for(const input of inputs){
    const result=classifyEnvelopeRay({...policy,t0:input.t0,t1:input.t1,query:(t0,t1)=>model.querySegment({...input,t0,t1})});
    results.push({name:input.name,result});
    if(result.status!=='blocked'){
      assert.equal(result.leaves[0].t0,input.t0);assert.equal(result.leaves.at(-1).t1,input.t1);
      for(let i=1;i<result.leaves.length;i++)assert.equal(result.leaves[i-1].t1,result.leaves[i].t0);
    }
  }
  const elapsedMs=performance.now()-started,counts={clear:0,blocked:0,unknown:0},unknownReasons={};let queries=0;
  for(const {result:r}of results.slice(0,273)){counts[r.status]++;queries+=r.queries;
    for(const leaf of r.leaves)if(leaf.kind==='unknown')unknownReasons[leaf.reason]=(unknownReasons[leaf.reason]??0)+1;}
  assert.equal(results.find(v=>v.name==='inside-control').result.status,'blocked');
  assert.equal(results.find(v=>v.name==='outside-control').result.status,'clear');
  assert.equal(results.find(v=>v.name==='crossing-control').result.status,'blocked');
  const sha=b=>createHash('sha256').update(b).digest('hex');
  await save('inputs.json',inputs);await save('results.json',results);
  for(const name of ['envelope-ray-classifier.mjs','composed-relief-envelope.mjs','parent-grid-height-envelope.mjs','planet-height-envelope.mjs','height-f32-envelope.mjs'])
    await save(name,await readFile(new URL('../engine/world/'+name,import.meta.url)));
  await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  const report={passed:true,policy,counts,queries,unknownReasons,elapsedMs,uniformsSha256:sha(u),recordsSha256:sha(records),fieldSha256:sha(field),
    controls:results.slice(273).map(v=>({name:v.name,status:v.result.status,queries:v.result.queries})),
    scope:'CPU operation-model traversal of captured clipped planet interval only; not whole requested Sun range, GPU visibility/first-root or frame performance acceptance'};
  await save('report.json',report);console.log(JSON.stringify(report));
}
const[capture,out,child]=process.argv.slice(2);assert.ok(capture&&out);
if(child==='child')await run(resolve(capture),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
