import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync,unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySkyEvidence(read) {
  const json=async name=>JSON.parse(await read(name));
  const reports={};
  for(const scope of ['positive','controls','frame']){
    const r=await json(scope+'/report.json'),owner=await json(scope+'/owner.json');
    assert.equal(r.passed,true);assert.deepEqual(r.errors,[]);assert.equal(owner.passed,true);
    assert.equal(owner.deadlineExpired,false);
    for(const [name,pin]of Object.entries(r.pins)){
      const bytes=await read(scope+'/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256,name);
    }
    reports[scope]=r;
  }
  assert.deepEqual(await json('controls/reference-report.json'),reports.positive);
  assert.deepEqual(await json('controls/reference-owner.json'),await json('positive/owner.json'));
  assert.equal(reports.positive.records.length,15);assert.equal(reports.controls.records.length,15);
  for(const record of reports.positive.records){
    assert.equal(record.maxUlp,0);
    const name=record.name,a=await read('positive/'+name+'-baseline.bin');
    assert.equal(a.length,33*17*8);
    for(const scope of ['positive','controls']){
      assert.deepEqual(await read(scope+'/'+name+'-frame.bin'),await read('positive/'+name+'-frame.bin'));
      const bytes=await read(scope+'/'+name+'-candidate.bin');assert.deepEqual(bytes,a);
      const state=await read(scope+'/'+name+'-scratch.bin');assert.equal(state.length,33*17*464);
      for(let i=0;i<33*17;i++){
        const start=i*464,mask=state.readUInt32LE(start+36);
        assert.equal(state.readUInt32LE(start+24),2);assert.equal(state.readUInt32LE(start+32),0);
        for(let slot=0;slot<13;slot++)assert.equal(state.readUInt32LE(start+48+slot*32+28),(mask&(1<<slot))?3:0);
      }
    }
    for(let i=0;i<33*17;i++)for(let c=0;c<4;c++){
      const value=decodeHalf(a.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(value)&&value>=0);
      if(c===3)assert.equal(value,1);
    }
  }
  for(const scope of ['positive','controls']){
    const naga=await json(scope+'/naga.json');assert.equal(naga.length,9);
    for(const module of naga){assert.equal(module.exitCode,0);assert.match(module.stdout,/PASS Naga; no GPU/);
      assert.equal(sha(await read(scope+'/assembled-'+module.file)),module.sha256);}
  }
  const half=reports.positive.records.find(r=>r.name==='planet-air-0.5');assert.equal(half.mask,8190);
  const negatives=await json('controls/negatives.json');assert.equal(negatives.length,6);
  for(const control of negatives){
    const state=await read('controls/negative-'+control.name+'-scratch.bin');assert.equal(state.length,33*17*464);
    let invalid=0;for(let i=0;i<33*17;i++)if(state.readUInt32LE(i*464+24)!==2||state.readUInt32LE(i*464+32)!==0)invalid++;
    assert.equal(invalid,561);assert.equal(control.invalid,invalid);
  }
  const seed=await read('controls/negative-stale-init-seed.bin');
  for(let i=0;i<561;i++){assert.equal(seed.readUInt32LE(i*464+24),2);assert.equal(seed.readUInt32LE(i*464+32),0);}
  const frame=reports.frame;assert.equal(frame.variant,'sky');assert.equal(frame.records.length,16);
  const oldArchive=await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
  assert.equal(sha(oldArchive),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
  const old=unzipSync(oldArchive);
  for(const binding of [0,1,2,3])assert.deepEqual(await read('frame/primary-'+binding+'.bin'),Buffer.from(old['primary-'+binding+'.bin']));
  for(const r of frame.records){
    assert.equal(r.name,'candidate');assert.equal(r.exact,true);
    const stem=`mode-${r.mode}-candidate-${r.sample}`;
    assert.deepEqual(await read('frame/'+stem+'.bin'),Buffer.from(old[`mode-${r.mode}-baseline-0.bin`]));
    const ticks=await read('frame/'+stem+'-timestamps.bin');assert.equal(ticks.length,16);
    assert.equal(Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6,r.gpuMs);
  }
  return {skyCases:15,negativeControls:6,fullFrameSamples:16,maxObservedF16Ulp:0,
    compiler:reports.positive.compiles,fullFrameCompiler:frame.compiles,
    promotionAccepted:false,limits:'Controlled source/numeric gates; no ordinary browser/native image or isolated FPS/startup acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [destination,positive,controls,frame]=process.argv.slice(2);assert.ok(destination&&positive&&controls&&frame);
  const roots={positive:resolve(positive),controls:resolve(controls),frame:resolve(frame)};
  const read=key=>{const slash=key.indexOf('/');return readFile(join(roots[key.slice(0,slash)],key.slice(slash+1)));};
  const summary=await verifySkyEvidence(read),entries={},blobs={};
  for(const [scope,root]of Object.entries(roots))for(const name of await readdir(root)){
    const bytes=await readFile(join(root,name)),hash=sha(bytes);
    entries[scope+'/'+name]={sha256:hash,bytes:bytes.length};
    if(!blobs['blobs/'+hash])blobs['blobs/'+hash]=new Uint8Array(bytes);
  }
  const index={version:1,entries,summary};blobs['index.json']=new TextEncoder().encode(JSON.stringify(index,null,2));
  const archive=zipSync(blobs,{level:6}),out=resolve(destination);await mkdir(out,{recursive:true});
  await writeFile(join(out,'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:sha(archive),summary},null,2));
}
