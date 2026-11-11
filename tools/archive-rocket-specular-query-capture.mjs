import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

const [captureRoot,sourceRoot,caseName,outputRoot,refresh]=process.argv.slice(2);
assert.ok(refresh===undefined||refresh==='--refresh-sources');
assert.ok(captureRoot&&sourceRoot&&/^[a-zA-Z0-9-]+$/.test(caseName)&&outputRoot,'Capture, checkout, unique case, destination required');
const output=resolve(outputRoot),sha=b=>createHash('sha256').update(b).digest('hex');
const parents=[
  {archive:'../rocket-camera-residency-20261111/captures-v2.json.gz',sha256:'7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'},
  {archive:'../rocket-ui-lighting-20261111/capture-v2.json.gz',sha256:'7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'},
];
const known={};
for(const ref of parents){
  const bytes=await readFile(resolve(output,ref.archive));assert.equal(sha(bytes),ref.sha256);ref.bytes=bytes.length;
  Object.assign(known,JSON.parse(gunzipSync(bytes,{maxOutputLength:128*1024*1024})).blobs);
}
let archive={version:1,parents,blobs:{},sources:{},cases:{}};
try{
  const oldManifest=JSON.parse(await readFile(join(output,'manifest.json'))),old=await readFile(join(output,'capture.json.gz'));
  assert.equal(old.length,oldManifest.bytes);assert.equal(sha(old),oldManifest.sha256);
  archive=JSON.parse(gunzipSync(old,{maxOutputLength:128*1024*1024}));assert.deepEqual(archive.parents,parents);
}catch(error){if(error.code!=='ENOENT')throw error;}
if(refresh)assert.ok(archive.cases[caseName],'Source refresh requires an existing immutable case');
else assert.equal(archive.cases[caseName],undefined,'Never replace a captured case');
function put(bytes){
  const hash=sha(bytes);
  if(!known[hash]&&!archive.blobs[hash])archive.blobs[hash]={bytes:bytes.length,base64:bytes.toString('base64')};
  return{sha256:hash,bytes:bytes.length};
}
const capture=resolve(captureRoot),files={};
for(const file of ['owner.json','stdout.log','stderr.log',...(await readdir(join(capture,'probe'))).map(name=>'probe/'+name)]){
  files[file]=put(await readFile(join(capture,file)));
}
if(refresh)assert.deepEqual(files,archive.cases[caseName].files,'Source refresh cannot replace captured bytes');
const provenance=JSON.parse(await readFile(join(capture,'probe/source-provenance.json')));
const profile=JSON.parse(await readFile(join(capture,'probe/authored-ui-lighting.json')));
for(const row of [...provenance.files,...profile.sources.map(row=>({...row,relativePath:row.path}))]){
  const path=resolve(sourceRoot,row.relativePath),rel=relative(resolve(sourceRoot),path);
  assert.ok(rel!=='..'&&!rel.startsWith('..\\')&&!rel.startsWith('../')&&!isAbsolute(rel));
  const bytes=await readFile(path);assert.equal(sha(bytes),row.sha256,'Captured source changed: '+row.relativePath);
  archive.sources[row.sha256]=put(bytes);
}
if(!refresh)archive.cases[caseName]={files};
const zipped=gzipSync(JSON.stringify(archive),{level:9});await mkdir(output,{recursive:true});
await writeFile(join(output,'capture.json.gz'),zipped);
await writeFile(join(output,'manifest.json'),JSON.stringify({version:1,bytes:zipped.length,sha256:sha(zipped),parents},null,2)+'\n');
console.log(JSON.stringify({caseName,bytes:zipped.length,sha256:sha(zipped),newBlobs:Object.keys(archive.blobs).length}));
