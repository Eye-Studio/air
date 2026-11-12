import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {readPointPairRhiEvidence} from './point-pair-rhi-evidence.mjs';

const [input,output]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={},blobs={};
const sha=b=>createHash('sha256').update(b).digest('hex');
async function retain(name){
  if(files[name])return Buffer.from(blobs[files[name].sha256].base64,'base64');
  const bytes=await readFile(join(root,name)),hash=sha(bytes);
  files[name]={sha256:hash,bytes:bytes.length};blobs[hash]??={bytes:bytes.length,base64:bytes.toString('base64')};return bytes;
}
const result=await readPointPairRhiEvidence('',{read:retain,terrainFirstSun:true});
for(const name of ['stdout.log','stderr.log','probe/report.json','probe/progress.json',
  'probe/source-tools__rocket-rhi-frame-gpu.mjs','probe/source-shaders__webgpu__terrain-first-sun-source.mjs',
  'probe/source-provenance.json'])await retain(name);
const provenance=JSON.parse(await retain('probe/source-provenance.json'));
for(const name of ['rhi/webgpu.js','shaders/webgpu/post.js']){
  const row=provenance.files.find(r=>r.relativePath===name);assert.ok(row,'Missing captured source provenance '+name);
  assert.equal(resolve(row.path),resolve(provenance.sourceRoot,name));const b=await readFile(row.path),hash=sha(b);assert.equal(hash,row.sha256,'Captured source drift');
  files['renderer-source/'+name]={sha256:hash,bytes:b.length};blobs[hash]??={bytes:b.length,base64:b.toString('base64')};
}
assert.deepEqual(await readPointPairRhiEvidence('',{terrainFirstSun:true,read:async name=>{
  assert.ok(files[name],'Missing retained file '+name);const ref=files[name],bytes=Buffer.from(blobs[ref.sha256].base64,'base64');
  assert.equal(bytes.length,ref.bytes);assert.equal(sha(bytes),ref.sha256);return bytes;
}}),result);
const archive={parents:[],blobs,cases:{rhi:{files}}},bytes=gzipSync(JSON.stringify(archive),{level:9});
const manifest={parents:[],bytes:bytes.length,sha256:sha(bytes),files:Object.keys(files).length,result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({bytes:manifest.bytes,sha256:manifest.sha256,files:manifest.files,accepted:result.accepted}));
