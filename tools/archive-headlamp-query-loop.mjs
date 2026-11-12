import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readHeadlampQueryLoopEvidence} from './headlamp-query-loop-evidence.mjs';

const [inputArg,outputArg]=process.argv.slice(2);
assert.ok(inputArg&&outputArg,'Usage: <completed capture> <new archive directory>');
const input=resolve(inputArg),output=resolve(outputArg);
const result=await readHeadlampQueryLoopEvidence(input),files={},blobs={};
const sha=b=>createHash('sha256').update(b).digest('hex');
async function walk(prefix=''){
  for(const entry of await readdir(join(input,prefix),{withFileTypes:true})){
    const name=prefix?prefix+'/'+entry.name:entry.name;
    assert.ok(!entry.isSymbolicLink(),'Evidence symlinks are not admitted');
    if(entry.isDirectory())await walk(name);
    else{
      assert.ok(entry.isFile());
      const b=await readFile(join(input,name)),key=sha(b);
      blobs[key]??={bytes:b.length,base64:b.toString('base64')};
      files[name]={sha256:key,bytes:b.length};
    }
  }
}
await walk();
const replay=await readHeadlampQueryLoopEvidence('',{read:async name=>{
  const ref=files[name];assert.ok(ref,'Missing evidence '+name);
  const bytes=Buffer.from(blobs[ref.sha256].base64,'base64');
  assert.equal(sha(bytes),ref.sha256);assert.equal(bytes.length,ref.bytes);return bytes;
}});
assert.deepEqual(replay,result);
const archive={schema:1,parents:[],cases:{headlamp:{files}},blobs};
const packed=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9});
const manifest={schema:1,parents:[],bytes:packed.length,sha256:sha(packed),result,
  promotion:{approved:false,reason:'Isolated seeded execution is not full-RHI or fast-start acceptance'}};
await mkdir(output);
await writeFile(join(output,'capture.json.gz'),packed,{flag:'wx'});
await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
