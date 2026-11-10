import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync,unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySolarEvidence(read){
  const report=JSON.parse(await read('probe/report.json'));
  const owner=JSON.parse(await read('owner.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.equal(report.variant,'solar');assert.deepEqual(report.errors,[]);
  assert.equal(report.width,320);assert.equal(report.height,192);assert.equal(report.records.length,16);
  for(const [name,pin]of Object.entries(report.pins)){
    const bytes=await read('probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256,name);
  }
  const archive=await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
  assert.equal(sha(archive),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
  const old=unzipSync(archive);
  for(const binding of [0,1,2,3])assert.deepEqual(await read(`probe/primary-${binding}.bin`),Buffer.from(old[`primary-${binding}.bin`]));
  const keys=new Set();
  for(const r of report.records){
    assert.equal(r.name,'candidate');assert.equal(r.exact,true);assert.ok([0,2,3,-1].includes(r.mode));
    assert.ok(Number.isInteger(r.sample)&&r.sample>=0&&r.sample<4);
    const key=`${r.mode}:${r.sample}`;assert.ok(!keys.has(key));keys.add(key);
    const stem=`probe/mode-${r.mode}-candidate-${r.sample}`;
    assert.deepEqual(await read(stem+'.bin'),Buffer.from(old[`mode-${r.mode}-baseline-0.bin`]));
    const ticks=await read(stem+'-timestamps.bin');assert.equal(ticks.length,16);
    assert.equal(Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6,r.gpuMs);
  }
  for(const mode of [0,2,3,-1]){
    const state=await read(`probe/mode-${mode}-solar-scratch.bin`);let consumed=0;
    for(let i=0;i<64*192;i++){
      const value=state.readUInt32LE(i*48+28);assert.ok(value===1||value===4);
      if(value===4)consumed++;
    }
    assert.ok(consumed>100,'Real atmosphere queries required');
  }
  const controls=JSON.parse(await read('probe/solar-controls.json'));
  assert.deepEqual(controls.map(c=>c.omit),['directSolarAirPrepare','directSolarAirBody','directSolarLighting']);
  for(const control of controls){
    const bytes=await read(`probe/negative-${control.omit}-scratch.bin`);let invalid=0;
    for(let i=0;i<64*192;i++)if(![1,4].includes(bytes.readUInt32LE(i*48+28)))invalid++;
    assert.equal(invalid,control.invalid);assert.ok(invalid>100);
  }
  return{fullFrameOutputs:16,negativeControls:3,observedF16Ulp:0,compiler:report.compiles,
    promotionAccepted:false,limits:'Full Direct fixture, no actor/post/presentation; Chrome contention, not game FPS or startup acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,destination]=process.argv.slice(2);assert.ok(input&&destination);
  const root=resolve(input),read=key=>readFile(join(root,key)),summary=await verifySolarEvidence(read);
  const entries={},blobs={};
  for(const prefix of ['', 'probe/'])for(const name of await readdir(join(root,prefix))){
    if(!prefix&&!['owner.json','stdout.log','stderr.log'].includes(name))continue;
    const key=prefix+name,bytes=await read(key),hash=sha(bytes);
    entries[key]={sha256:hash,bytes:bytes.length};blobs['blobs/'+hash]=new Uint8Array(bytes);
  }
  blobs['index.json']=new TextEncoder().encode(JSON.stringify({version:1,entries,summary},null,2));
  const archive=zipSync(blobs,{level:6});await mkdir(resolve(destination),{recursive:true});
  await writeFile(join(resolve(destination),'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:sha(archive),summary},null,2));
}
