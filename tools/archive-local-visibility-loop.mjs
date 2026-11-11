import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readLocalVisibilityLoopEvidence} from './local-visibility-loop-evidence.mjs';
import {readLocalVisibilityLoopRhiEvidence} from './local-visibility-loop-rhi-evidence.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function archiveLocalVisibilityLoop(input,output,{rhi=false,failedPreflight=null}={}){
  assert.equal(typeof rhi,'boolean');
  const verify=rhi?readLocalVisibilityLoopRhiEvidence:readLocalVisibilityLoopEvidence;
  const result=await verify(input),files={},blobs={},sources={};
  const put=bytes=>{const key=sha(bytes);blobs[key]??={bytes:bytes.length,base64:bytes.toString('base64')};return{sha256:key,bytes:bytes.length};};
  async function walk(base,prefix='',dest=''){
    for(const entry of await readdir(join(base,prefix),{withFileTypes:true})){
      const name=prefix?prefix+'/'+entry.name:entry.name;
      assert.ok(!entry.isSymbolicLink());
      if(entry.isDirectory())await walk(base,name,dest);
      else{
        assert.ok(entry.isFile());files[dest+name]=put(await readFile(join(base,name)));
      }
    }
  }
  await walk(input);
  if(failedPreflight)await walk(failedPreflight,'','failed-preflight/');
  if(rhi){
    const provenance=JSON.parse(await readFile(join(input,'probe/renderer-sources.json')));
    const metadata=JSON.parse(await readFile(join(input,'probe/input-metadata.json'))),root=resolve(provenance.sourceRoot);
    assert.equal(root,resolve(metadata.sourceRoot));
    const rows=[...provenance.files,...Object.entries(metadata.sourceHashes).map(([relativePath,sha256])=>({relativePath,sha256}))];
    for(const row of rows){
      const path=resolve(root,row.relativePath);assert.ok(path.startsWith(root+sep));
      const bytes=await readFile(path);assert.equal(sha(bytes),row.sha256);sources[row.relativePath]=put(bytes);
    }
  }
  const replay=await verify('',{read:async name=>{
    const ref=files[name];assert.ok(ref);const b=Buffer.from(blobs[ref.sha256].base64,'base64');
    assert.equal(sha(b),ref.sha256);assert.equal(b.length,ref.bytes);return b;
  }});assert.deepEqual(replay,result);
  const archive={schema:1,parents:[],cases:{loop:{files,...(rhi?{sources}:{})}},blobs};
  const packed=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9});
  const manifest={schema:1,parents:[],bytes:packed.length,sha256:sha(packed),result,
    promotion:{approved:false,reason:rhi?'Frozen Lab result does not qualify terrain/browser/native activation':'Isolated pipeline/seeded execution does not qualify application activation'}};
  await mkdir(output,{recursive:true});
  await writeFile(join(output,'capture.json.gz'),packed,{flag:'wx'});
  await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {bytes:manifest.bytes,sha256:manifest.sha256,result};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.ok([4,5,6].includes(process.argv.length));assert.ok(process.argv[4]===undefined||process.argv[4]==='rhi');
  console.log(JSON.stringify(await archiveLocalVisibilityLoop(resolve(process.argv[2]),resolve(process.argv[3]),
    {rhi:process.argv[4]==='rhi',failedPreflight:process.argv[5]?resolve(process.argv[5]):null})));
}
