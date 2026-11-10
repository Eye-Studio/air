import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync,unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {verifyQueryDepthEvidence} from './pack-query-depth-evidence.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
async function pinnedArchive(path,hash){
  const bytes=await readFile(new URL(path,import.meta.url));assert.equal(sha(bytes),hash);
  const blobs=unzipSync(bytes),index=JSON.parse(Buffer.from(blobs['index.json']));
  return key=>{const pin=index.entries[key];assert.ok(pin,key);const data=Buffer.from(blobs['blobs/'+pin.sha256]);
    assert.equal(data.length,pin.bytes);assert.equal(sha(data),pin.sha256);return data;};
}
async function runReport(read,scope){
  const owner=JSON.parse(await read(scope+'/owner.json')),report=JSON.parse(await read(scope+'/probe/report.json'));
  assert.equal(owner.code,0);assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins??{})){
    assert.ok(name&&!name.includes('/')&&!name.includes('\\')&&!name.includes('..'));
    const bytes=await read(scope+'/probe/'+name);assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  return report;
}
export async function verifyQueryStorageEvidence(read){
  const report=JSON.parse(await read('frame/probe/report.json'));assert.equal(report.variant,'directional-storage-cost');
  const full=await verifyQueryDepthEvidence(key=>read('frame/'+key));
  const oldSun=await pinnedArchive('../docs/evidence/direct-directional-composition-20261110/qualification.zip',
    '2be187f8cbedb46c0d22e410c7e39b92c8c701a9c4d84014b75addd601a3379f');
  const sun=await runReport(read,'sun');assert.equal(sun.directional,true);assert.equal(sun.stride,464);assert.equal(sun.lineLighting,false);
  const cases=JSON.parse(await read('sun/probe/cases.json'));
  assert.deepEqual(cases,JSON.parse(oldSun('sun/probe/cases.json')));assert.equal(cases.length,27);assert.equal(sun.records.length,27);
  for(const name of ['spheres.bin','boxes.bin','lights.bin','hit0.bin','hit1.bin','hit2.bin','hit3.bin'])
    assert.deepEqual(await read('sun/probe/'+name),oldSun('sun/probe/'+name));
  for(const file of ['reference','directSunShadowBody','directSunShadowCharacter','directSolarVisibility'])
    assert.deepEqual(await read('sun/probe/'+file+'.wgsl'),oldSun('sun/probe/'+file+'.wgsl'));
  const reset='  for (var lane = 0u; lane < 10u; lane++) { directStageRecords[recordIndex].skyQueries[lane] = DirectSkyQuery(); }';
  const previous=oldSun('sun/probe/directSunShadowPrepare.wgsl').toString();assert.equal(previous.split(reset).length,2);
  assert.equal((await read('sun/probe/directSunShadowPrepare.wgsl')).toString(),previous.replace(reset,''));
  let exact=0,negative=0;
  for(const [index,c]of cases.entries()){
    assert.deepEqual(await read(`sun/probe/${c.name}-frame.bin`),oldSun(`sun/probe/${c.name}-frame.bin`));
    assert.deepEqual(await read(`sun/probe/${c.name}-character.bin`),oldSun(`sun/probe/${c.name}-character.bin`));
    const a=await read(`sun/probe/${c.name}-reference.bin`),b=await read(`sun/probe/${c.name}-candidate.bin`);
    assert.deepEqual(a,oldSun(`sun/probe/${c.name}-reference.bin`));assert.equal(a.length,91*16);assert.equal(b.length,91*464);
    const bad=Boolean(c.omitBody||c.omitPrepare||c.omitCharacter||c.omitReduce||c.invalidCount||c.invalidState);
    let errors=0,maxError=0,positive=0;
    for(let i=0;i<91;i++){
      if(b.readUInt32LE(i*464+32)!==0||b.readUInt32LE(i*464+28)===3)errors++;
      const x=a.readFloatLE(i*16+12),y=b.readFloatLE(i*464+12);assert.ok(Number.isFinite(x)&&Number.isFinite(y));
      maxError=Math.max(maxError,Math.abs(x-y));if(x>0)positive++;
      if(!bad)assert.equal(a.readUInt32LE(i*16+12),b.readUInt32LE(i*464+12));
    }
    const r=sun.records[index];assert.equal(r.name,c.name);assert.equal(r.queryErrors,errors);assert.equal(r.maxError,maxError);assert.equal(r.positiveChannels,positive);
    if(bad){assert.ok(errors>0);negative++;}else{assert.equal(errors,0);exact++;}
  }
  const disabled=await read('sun/probe/sun-disabled-candidate.bin');let poisoned=0;
  for(let i=0;i<91;i++)for(let word=0;word<80;word++){
    assert.equal(disabled.readUInt32LE(i*464+48+word*4),0x7fc01234);poisoned++;
  }
  assert.equal(exact,21);assert.equal(negative,6);
  const blocked=await read('sun/probe/body-blocker-reference.bin'),clear=await read('sun/probe/body-disabled-reference.bin');let bodyWitness=0;
  for(let i=0;i<91;i++)if(blocked.readFloatLE(i*16+12)!==clear.readFloatLE(i*16+12))bodyWitness++;
  assert.ok(bodyWitness>0);assert.equal(sun.bodyWitnessChannels,bodyWitness);
  const oldSky=await pinnedArchive('../docs/evidence/direct-sky-queries-20261110/qualification.zip',
    '5168b7111b04e5272954b15a1a3ca599f70cab441465549a35659e896a48369e');
  const sky=await runReport(read,'sky');assert.equal(sky.passed,true);assert.equal(sky.variant,'storage');assert.equal(sky.records.length,15);
  assert.deepEqual(sky.records.map(r=>r.name),JSON.parse(oldSky('positive/report.json')).records.map(r=>r.name));
  assert.deepEqual(JSON.parse(await read('sky/probe/reference-report.json')),JSON.parse(oldSky('positive/report.json')));
  assert.deepEqual(JSON.parse(await read('sky/probe/reference-owner.json')),JSON.parse(oldSky('positive/owner.json')));
  const manifest=JSON.parse(await read('sky/probe/manifest.json'));
  for(const stage of manifest.stageCatalog)
    assert.deepEqual(await read('sky/probe/assembled-'+stage.file),await read('frame/probe/candidate-'+stage.id+'.wgsl'));
  let maxUlp=0;
  for(const r of sky.records){
    assert.deepEqual(await read(`sky/probe/${r.name}-frame.bin`),oldSky(`positive/${r.name}-frame.bin`));
    const a=await read(`sky/probe/${r.name}-baseline.bin`),b=await read(`sky/probe/${r.name}-candidate.bin`);
    assert.deepEqual(a,oldSky(`positive/${r.name}-baseline.bin`));assert.equal(a.length,561*8);assert.equal(b.length,a.length);
    let ulp=0,positive=0;
    for(let i=0;i<561;i++)for(let k=0;k<4;k++){
      const x=a.readUInt16LE(i*8+k*2),y=b.readUInt16LE(i*8+k*2),vx=decodeHalf(x),vy=decodeHalf(y);
      assert.ok(Number.isFinite(vx)&&Number.isFinite(vy)&&vx>=0&&vy>=0);
      if(k===3){assert.equal(vx,1);assert.equal(vy,1);}else{ulp=Math.max(ulp,Math.abs(x-y));if(vx>1e-5)positive++;}
    }
    assert.equal(ulp,r.maxUlp);assert.equal(positive,r.positive);assert.ok(ulp<=1);maxUlp=Math.max(maxUlp,ulp);
    const state=await read(`sky/probe/${r.name}-scratch.bin`);assert.equal(state.length,561*464);
    for(let i=0;i<561;i++){
      const start=i*464,mask=state.readUInt32LE(start+36);assert.equal(state.readUInt32LE(start+24),2);assert.equal(state.readUInt32LE(start+32),0);
      for(let slot=0;slot<13;slot++)assert.equal(state.readUInt32LE(start+48+slot*32+28),(mask&(1<<slot))?3:0);
    }
  }
  const controls=JSON.parse(await read('sky/probe/negatives.json'));
  assert.deepEqual(controls.map(c=>c.name),['missing-view','missing-sun-prepare','missing-sun-body','truncated-sun','missing-resolve','stale-init']);
  for(const c of controls){
    const state=await read(`sky/probe/negative-${c.name}-scratch.bin`);assert.equal(state.length,561*464);let invalid=0;
    for(let i=0;i<561;i++)if(state.readUInt32LE(i*464+24)!==2||state.readUInt32LE(i*464+32)!==0)invalid++;
    assert.equal(invalid,561);assert.equal(c.invalid,invalid);
  }
  const seed=await read('sky/probe/negative-stale-init-seed.bin');
  assert.equal(seed.length,561*464);
  for(let i=0;i<561;i++){assert.equal(seed.readUInt32LE(i*464+24),2);assert.equal(seed.readUInt32LE(i*464+32),0);}
  const naga=JSON.parse(await read('sky/probe/naga.json'));assert.equal(naga.length,18);
  for(const m of naga){assert.equal(m.exitCode,0);assert.match(m.stdout,/PASS Naga; no GPU/);
    assert.equal(sha(await read('sky/probe/assembled-'+m.file)),m.sha256);}
  return {full,sun:{exactCases:exact,negativeCases:negative,disabledPoisonWords:poisoned,bodyWitness},sky:{cases:15,negativeControls:6,maxUlp},
    promotionAccepted:false,limits:'Current three-job numeric/storage proof with inherited unchanged local kernels; not ordinary game FPS, startup or native-window acceptance'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [destination,frame,sun,sky]=process.argv.slice(2);assert.ok(destination&&frame&&sun&&sky);
  const roots={frame:resolve(frame),sun:resolve(sun),sky:resolve(sky)};
  const read=key=>{const slash=key.indexOf('/');return readFile(join(roots[key.slice(0,slash)],key.slice(slash+1)));};
  const summary=await verifyQueryStorageEvidence(read),entries={},blobs={};
  for(const [scope,root]of Object.entries(roots))for(const prefix of ['', 'probe/'])for(const name of await readdir(join(root,prefix))){
    if(!prefix&&!['owner.json','stdout.log','stderr.log'].includes(name))continue;
    const bytes=await readFile(join(root,prefix,name)),hash=sha(bytes);entries[scope+'/'+prefix+name]={bytes:bytes.length,sha256:hash};
    blobs['blobs/'+hash]=new Uint8Array(bytes);
  }
  blobs['index.json']=new TextEncoder().encode(JSON.stringify({version:1,entries,summary},null,2));
  const bytes=zipSync(blobs,{level:6});await mkdir(resolve(destination),{recursive:true});
  await writeFile(join(resolve(destination),'qualification.zip'),bytes,{flag:'wx'});
  console.log(JSON.stringify({bytes:bytes.length,sha256:sha(bytes),summary},null,2));
}
