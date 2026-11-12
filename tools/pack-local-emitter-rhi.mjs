import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readLocalEmitterRhiEvidence} from './local-emitter-rhi-evidence.mjs';
const [inputArg,failedArg,outArg]=process.argv.slice(2);
assert.ok(inputArg&&failedArg&&outArg,'Usage: <completed capture> <retained failed setup> <new output>');
const input=resolve(inputArg),failed=resolve(failedArg),out=resolve(outArg),sha=b=>createHash('sha256').update(b).digest('hex');
const result=await readLocalEmitterRhiEvidence(input),files={},failedFiles={},sources={},blobs={};
const put=b=>{const key=sha(b);blobs[key]??={bytes:b.length,base64:b.toString('base64')};return {sha256:key,bytes:b.length};};
async function walk(base,destination,prefix=''){
  for(const entry of await readdir(join(base,prefix),{withFileTypes:true})){
    const name=prefix?prefix+'/'+entry.name:entry.name;assert.ok(!entry.isSymbolicLink());
    if(entry.isDirectory())await walk(base,destination,name);
    else{assert.ok(entry.isFile());destination[name]=put(await readFile(join(base,name)));}
  }
}
const failedOwner=JSON.parse(await readFile(join(failed,'owner.json')));
assert.equal(failedOwner.code,1);assert.equal(failedOwner.deadlineExpired,false);
assert.match(await readFile(join(failed,'stderr.log'),'utf8'),/Do not time a reflection preview/);
await walk(input,files);await walk(failed,failedFiles);
const provenance=JSON.parse(await readFile(join(input,'probe/source-provenance.json'))),root=resolve(provenance.sourceRoot);
for(const row of provenance.files){
  const path=resolve(root,row.relativePath);assert.ok(path.startsWith(root+sep));
  const b=await readFile(path);assert.equal(sha(b),row.sha256,'Renderer source changed since capture: '+row.relativePath);
  sources[row.relativePath]=put(b);
}
const replay=await readLocalEmitterRhiEvidence('',{read:async n=>{
  const ref=files[n];assert.ok(ref);const b=Buffer.from(blobs[ref.sha256].base64,'base64');
  assert.equal(sha(b),ref.sha256);assert.equal(b.length,ref.bytes);return b;
}});assert.deepEqual(replay,result);
const archive={schema:1,parents:[],cases:{rhi:{files,sources},failedPreparation:{files:failedFiles}},blobs};
const packed=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9});
const manifest={schema:1,parents:[],bytes:packed.length,sha256:sha(packed),result,failedPreparation:{owner:failedOwner,
  reason:'Compiled-versus-published reflection readiness checked before a real frame'},promotion:{approved:false,
  reason:'Cost gates failed; no ordinary/native/browser/startup acceptance'}};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),packed,{flag:'wx'});
await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({bytes:packed.length,sha256:manifest.sha256,accepted:result.accepted}));
