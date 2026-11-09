import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function packIndirectPrimaryEvidence(inputs,output){
  assert.ok(isAbsolute(output)&&inputs.length===2&&inputs.every(x=>isAbsolute(x.directory)));
  assert.deepEqual(inputs.map(x=>x.label),['preliminary','qualified']);await mkdir(output);await mkdir(join(output,'blobs'));
  const blobs=new Map(),runs={};
  for(const {label,directory} of inputs){
    const raw=await readFile(join(directory,'report.json')),report=JSON.parse(raw);
    assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);assert.equal(report.after.liveTickets,0);assert.equal(report.after.slots,0);
    if(label==='qualified'){assert.equal(report.sampleCoverage.length,6);assert.ok(report.witnesses);assert.ok(report.stageTiming);}
    const artifacts={};
    async function store(name,bytes){
      const hash=sha(bytes);if(!blobs.has(hash)){
        const compressed=gzipSync(bytes,{level:9}),file='blobs/'+hash+'.gz';
        await writeFile(join(output,file),compressed,{flag:'wx'});
        blobs.set(hash,{file,bytes:bytes.length,sha256:hash,storedBytes:compressed.length,storedSha256:sha(compressed)});
      }
      artifacts[name]=blobs.get(hash);
    }
    for(const [name,pin] of Object.entries(report.pins)){
      assert.match(name,/^[a-zA-Z0-9_.-]+$/);const bytes=await readFile(join(directory,name));
      assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);await store(name,bytes);
    }
    await store('report.json',raw);runs[label]={qualifiedCoverage:label==='qualified',artifacts};
  }
  const index={version:1,scope:'Primary camera/GI timestamp evidence. Preliminary lacks per-frame poison and independent house/floor gates; retained, not retroactively qualified.',runs,
    blobs:blobs.size,storedBytes:[...blobs.values()].reduce((n,b)=>n+b.storedBytes,0)};
  await writeFile(join(output,'index.json'),JSON.stringify(index,null,2),{flag:'wx'});return {blobs:index.blobs,storedBytes:index.storedBytes};
}

export async function appendIndirectPrimaryProfile(directory,output){
  assert.ok(isAbsolute(directory)&&isAbsolute(output));
  const oldRaw=await readFile(join(output,'index.json')),index=JSON.parse(oldRaw);
  assert.deepEqual(Object.keys(index.runs),['preliminary','qualified']);
  const oldRuns=JSON.stringify(index.runs),blobs=new Map();
  for(const run of Object.values(index.runs))for(const pin of Object.values(run.artifacts))blobs.set(pin.sha256,pin);
  const raw=await readFile(join(directory,'report.json')),report=JSON.parse(raw),artifacts={};
  assert.equal(report.passed,true);assert.equal(report.profilePoisoned,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.sampleCoverage.length,6);assert.equal(report.witnesses.passed,true);assert.equal(report.after.liveTickets,0);
  async function store(name,bytes){
    const hash=sha(bytes);if(!blobs.has(hash)){
      const compressed=gzipSync(bytes,{level:9}),file='blobs/'+hash+'.gz';await writeFile(join(output,file),compressed,{flag:'wx'});
      blobs.set(hash,{file,bytes:bytes.length,sha256:hash,storedBytes:compressed.length,storedSha256:sha(compressed)});
    }
    artifacts[name]=blobs.get(hash);
  }
  for(const [name,pin] of Object.entries(report.pins)){
    assert.match(name,/^[a-zA-Z0-9_.-]+$/);const bytes=await readFile(join(directory,name));
    assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);await store(name,bytes);
  }
  await store('report.json',raw);await store('previous-index.json',oldRaw);
  assert.equal(JSON.stringify(index.runs),oldRuns,'Existing runs must stay unchanged');
  index.runs['profile-qualified']={qualifiedCoverage:true,profilePoisoned:true,artifacts};
  index.blobs=blobs.size;index.storedBytes=[...blobs.values()].reduce((n,b)=>n+b.storedBytes,0);
  await writeFile(join(output,'index.json'),JSON.stringify(index,null,2));
  return {blobs:index.blobs,storedBytes:index.storedBytes};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [first,second,output]=process.argv.slice(2);
  if(first==='--append-profile')console.log(await appendIndirectPrimaryProfile(second,output));
  else console.log(await packIndirectPrimaryEvidence([{label:'preliminary',directory:first},{label:'qualified',directory:second}],output));
}
