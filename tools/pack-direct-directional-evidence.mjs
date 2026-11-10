import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifySolarEvidence} from './pack-direct-solar-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifyDirectionalEvidence(read){
  const full=await verifySolarEvidence(key=>read('frame/'+key));
  assert.equal(full.negativeControls,13);
  const json=async key=>JSON.parse(await read('sun/'+key));
  const owner=await json('owner.json'),report=await json('probe/report.json'),cases=await json('probe/cases.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.deepEqual(report.errors,[]);assert.equal(report.directional,true);
  assert.equal(report.packed,true);assert.equal(report.stride,464);assert.equal(report.lineLighting,false);
  const names=['mode-0','mode-0.5','mode-1','mode-1.5','mode-2','mode-2.5','mode-3','off',
    'sun-disabled','dim','intensity-threshold','intensity-above','grazing-below','grazing-above',
    'reverse-Sun','small-disc','large-disc','body-blocker','body-disabled','triangle-bvh','analytic-bvh',
    'missing-body','missing-producer','missing-character','missing-reduce','invalid-state','invalid-count'];
  assert.deepEqual(cases.map(c=>c.name),names);assert.deepEqual(report.records.map(r=>r.name),names);
  let exact=0,negative=0;
  for(const [index,c]of cases.entries()){
    const a=await read(`sun/probe/${c.name}-reference.bin`),b=await read(`sun/probe/${c.name}-candidate.bin`);
    assert.equal(a.length,91*16);assert.equal(b.length,91*464);
    const bad=Boolean(c.omitBody||c.omitPrepare||c.omitCharacter||c.omitReduce||c.invalidCount||c.invalidState);
    let errors=0,maxError=0;
    for(let i=0;i<91;i++){
      if(b.readUInt32LE(i*464+32)!==0||b.readUInt32LE(i*464+28)===3)errors++;
      const x=a.readFloatLE(i*16+12),y=b.readFloatLE(i*464+12);
      assert.ok(Number.isFinite(x)&&Number.isFinite(y));maxError=Math.max(maxError,Math.abs(x-y));
      if(!bad)assert.equal(a.readUInt32LE(i*16+12),b.readUInt32LE(i*464+12),'Exact solar F32 words required');
    }
    assert.equal(report.records[index].queryErrors,errors);assert.equal(report.records[index].maxError,maxError);
    if(bad){assert.ok(errors>0);negative++;}else{assert.equal(errors,0);assert.equal(maxError,0);exact++;}
  }
  const blocked=await read('sun/probe/body-blocker-reference.bin'),clear=await read('sun/probe/body-disabled-reference.bin');
  let witness=0;for(let i=0;i<91;i++)if(blocked.readFloatLE(i*16+12)!==clear.readFloatLE(i*16+12))witness++;
  assert.ok(witness>0);assert.equal(report.bodyWitnessChannels,witness);
  return{full,directional:{exactCases:exact,negativeCases:negative,bodyWitnessChannels:witness},promotionAccepted:false,
    limits:'Canonical Direct numeric/protocol proof, not ordinary startup, whole-frame FPS or native window acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [destination,frame,sun]=process.argv.slice(2);assert.ok(destination&&frame&&sun);
  const roots={frame:resolve(frame),sun:resolve(sun)};
  const read=key=>{const slash=key.indexOf('/');return readFile(join(roots[key.slice(0,slash)],key.slice(slash+1)));};
  const summary=await verifyDirectionalEvidence(read),entries={},blobs={};
  for(const [scope,root]of Object.entries(roots))for(const prefix of ['', 'probe/'])
    for(const name of await readdir(join(root,prefix))){
      if(!prefix&&!['owner.json','stderr.log','stdout.log'].includes(name))continue;
      const bytes=await readFile(join(root,prefix,name)),hash=sha(bytes);
      entries[scope+'/'+prefix+name]={sha256:hash,bytes:bytes.length};blobs['blobs/'+hash]=new Uint8Array(bytes);
    }
  blobs['index.json']=new TextEncoder().encode(JSON.stringify({version:1,entries,summary},null,2));
  const archive=zipSync(blobs,{level:6});await mkdir(resolve(destination),{recursive:true});
  await writeFile(join(resolve(destination),'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:sha(archive),summary},null,2));
}
