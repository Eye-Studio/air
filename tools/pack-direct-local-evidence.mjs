import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySolarEvidence} from './pack-direct-solar-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifyLocalEvidence(read){
  const full=await verifySolarEvidence(key=>read('frame/'+key));
  assert.equal(full.negativeControls,9);
  const summaries=[];
  for(const scope of ['lit','unlit']){
    const json=async name=>JSON.parse(await read(scope+'/'+name));
    const owner=await json('owner.json'),report=await json('probe/report.json'),cases=await json('probe/cases.json');
    assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
    assert.deepEqual(report.errors,[]);assert.equal(report.packed,true);assert.equal(report.stride,464);
    assert.equal(report.lineLighting,scope==='lit');assert.equal(cases.length,22);assert.equal(report.records.length,22);
    let exact=0,negative=0;
    for(const c of cases){
      const a=await read(`${scope}/probe/${c.name}-reference.bin`),b=await read(`${scope}/probe/${c.name}-candidate.bin`);
      assert.equal(a.length,91*16);assert.equal(b.length,91*464);
      const bad=Boolean(c.omitBody||c.omitPrepare||c.omitCharacter||c.omitFirstBody&&report.lineLighting||c.invalidCount||c.invalidState);
      let errors=0,maxError=0;
      for(let i=0;i<91;i++){
        if(b.readUInt32LE(i*464+32)!==0)errors++;
        for(let k=0;k<3;k++){
          const x=a.readFloatLE(i*16+k*4),y=b.readFloatLE(i*464+k*4);
          assert.ok(Number.isFinite(x)&&Number.isFinite(y));maxError=Math.max(maxError,Math.abs(x-y));
          if(!bad)assert.equal(a.readUInt32LE(i*16+k*4),b.readUInt32LE(i*464+k*4),'Exact RGB F32 words required');
        }
      }
      const record=report.records.find(r=>r.name===c.name);assert.ok(record);
      assert.equal(record.queryErrors,errors);assert.equal(record.maxError,maxError);
      if(bad){assert.ok(errors>0);negative++;}else{assert.equal(errors,0);assert.equal(maxError,0);exact++;}
    }
    assert.ok(report.bodyWitnessChannels>0);
    if(report.lineLighting)assert.ok(report.additionalLightWitnessChannels>0);else assert.equal(report.additionalLightWitnessChannels,0);
    summaries.push({scope,exactCases:exact,negativeCases:negative});
  }
  return{full,local:summaries,promotionAccepted:false,
    limits:'Canonical numeric/protocol proof; no ordinary startup/FPS, actor/post or native window acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [destination,frame,lit,unlit,...failed]=process.argv.slice(2);assert.ok(destination&&frame&&lit&&unlit);
  const roots={frame:resolve(frame),lit:resolve(lit),unlit:resolve(unlit)};
  const read=key=>{const slash=key.indexOf('/');return readFile(join(roots[key.slice(0,slash)],key.slice(slash+1)));};
  const summary=await verifyLocalEvidence(read),entries={},blobs={};
  const add=(key,bytes)=>{const hash=sha(bytes);entries[key]={sha256:hash,bytes:bytes.length};blobs['blobs/'+hash]=new Uint8Array(bytes);};
  for(const [scope,root]of Object.entries(roots))for(const prefix of ['', 'probe/'])
    for(const name of await readdir(join(root,prefix))){
      if(!prefix&&!['owner.json','stderr.log','stdout.log'].includes(name))continue;
      add(scope+'/'+prefix+name,await readFile(join(root,prefix,name)));
    }
  for(const [i,path]of failed.entries()){
    const owner=JSON.parse(await readFile(join(resolve(path),'owner.json')));assert.equal(owner.passed,false);assert.equal(owner.code,1);
    for(const name of ['owner.json','stderr.log'])add(`rejected/${i}/${name}`,await readFile(join(resolve(path),name)));
  }
  blobs['index.json']=new TextEncoder().encode(JSON.stringify({version:1,entries,summary},null,2));
  const archive=zipSync(blobs,{level:6});await mkdir(resolve(destination),{recursive:true});
  await writeFile(join(resolve(destination),'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:sha(archive),summary},null,2));
}
