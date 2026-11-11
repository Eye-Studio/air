import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readLocalVisibilityLoopEvidence} from './local-visibility-loop-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function archiveLocalVisibilityLoop(input,output){
  const result=await readLocalVisibilityLoopEvidence(input),files={},blobs={};
  async function walk(prefix=''){
    for(const entry of await readdir(join(input,prefix),{withFileTypes:true})){
      const name=prefix?prefix+'/'+entry.name:entry.name;
      assert.ok(!entry.isSymbolicLink());
      if(entry.isDirectory())await walk(name);
      else{
        assert.ok(entry.isFile());const bytes=await readFile(join(input,name)),key=sha(bytes);
        files[name]={sha256:key,bytes:bytes.length};blobs[key]??={bytes:bytes.length,base64:bytes.toString('base64')};
      }
    }
  }
  await walk();
  const replay=await readLocalVisibilityLoopEvidence('',{read:async name=>{
    const ref=files[name];assert.ok(ref);const b=Buffer.from(blobs[ref.sha256].base64,'base64');
    assert.equal(sha(b),ref.sha256);assert.equal(b.length,ref.bytes);return b;
  }});assert.deepEqual(replay,result);
  const archive={schema:1,parents:[],cases:{loop:{files}},blobs};
  const packed=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9});
  const manifest={schema:1,parents:[],bytes:packed.length,sha256:sha(packed),result,
    promotion:{approved:false,reason:'Isolated pipeline/seeded execution does not qualify application activation'}};
  await mkdir(output,{recursive:true});
  await writeFile(join(output,'capture.json.gz'),packed,{flag:'wx'});
  await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {bytes:manifest.bytes,sha256:manifest.sha256,result};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);console.log(JSON.stringify(await archiveLocalVisibilityLoop(resolve(process.argv[2]),resolve(process.argv[3]))));
}
