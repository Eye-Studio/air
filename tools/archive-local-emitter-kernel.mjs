import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readLocalEmitterAbsenceExecution} from './local-emitter-absence-execution-evidence.mjs';
import {readHeadlampQueryLoopEvidence} from './headlamp-query-loop-evidence.mjs';

const [profile,inputArg,outArg]=process.argv.slice(2);
const readers={absence:readLocalEmitterAbsenceExecution,headlamp:readHeadlampQueryLoopEvidence};
assert.ok(Object.hasOwn(readers,profile)&&inputArg&&outArg,'Usage: <absence|headlamp> <completed capture> <new output>');
const input=resolve(inputArg),out=resolve(outArg),verify=readers[profile];
const result=await verify(input),files={},blobs={},sha=b=>createHash('sha256').update(b).digest('hex');
async function walk(prefix=''){
  for(const entry of await readdir(join(input,prefix),{withFileTypes:true})){
    const name=prefix?prefix+'/'+entry.name:entry.name;assert.ok(!entry.isSymbolicLink());
    if(entry.isDirectory())await walk(name);
    else{assert.ok(entry.isFile());const b=await readFile(join(input,name)),key=sha(b);
      blobs[key]??={bytes:b.length,base64:b.toString('base64')};files[name]={sha256:key,bytes:b.length};}
  }
}
await walk();
assert.deepEqual(await verify('',{read:async name=>{
  const ref=files[name];assert.ok(ref);const b=Buffer.from(blobs[ref.sha256].base64,'base64');
  assert.equal(sha(b),ref.sha256);assert.equal(b.length,ref.bytes);return b;
}}),result);
const packed=gzipSync(Buffer.from(JSON.stringify({schema:1,parents:[],cases:{[profile]:{files}},blobs})),{level:9});
const manifest={schema:1,parents:[],bytes:packed.length,sha256:sha(packed),result,
  promotion:{approved:false,reason:'Seeded isolated kernel evidence does not qualify ordinary runtime activation'}};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),packed,{flag:'wx'});
await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
