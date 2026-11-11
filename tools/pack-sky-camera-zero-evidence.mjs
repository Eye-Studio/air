import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(process.argv.length,2);
const out='docs/evidence/sky-camera-zero-20261111';
const references=[
  ['rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
  ['atmosphere-query-budget-20261111/capture.json.gz','1978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb'],
];
const known=new Set(),parents=[];
for(const [path,hash]of references){
  const bytes=readFileSync(join('docs/evidence',path));assert.equal(sha(bytes),hash);
  parents.push({archive:'../'+path,sha256:hash,bytes:bytes.length});
  for(const key of Object.keys(JSON.parse(gunzipSync(bytes)).blobs))known.add(key);
}
const archive={version:1,parents,cases:{},blobs:{}};
const retain=bytes=>{
  const key=sha(bytes);
  if(!known.has(key))archive.blobs[key]={bytes:bytes.length,base64:bytes.toString('base64')};
  return {sha256:key,bytes:bytes.length};
};
function walk(root,prefix=''){
  return readdirSync(join(root,prefix),{withFileTypes:true}).flatMap(e=>{
    assert.ok(!e.isSymbolicLink(),'Evidence must not traverse external links');
    const path=prefix?prefix+'/'+e.name:e.name;
    return e.isDirectory()?walk(root,path):[path];
  });
}
for(const [name,folder]of [
  ['short-failed','rocket-sky-zero-fullframe-rhi-gpu-20261111'],
  ['inclusive','rocket-sky-zero-inclusive-rhi-gpu-20261111'],
]){
  const root=resolve('.air-agents',folder),record={files:{},sources:{}};
  // Caller must finish and independently analyze both captures before packing.
  JSON.parse(readFileSync(join(root,'independent-analysis.json')));
  for(const path of walk(root))record.files[path]=retain(readFileSync(join(root,path)));
  for(const source of JSON.parse(readFileSync(join(root,'probe/source-provenance.json'))).files){
    const bytes=readFileSync(source.path);
    assert.equal(sha(bytes),source.sha256,'Captured renderer source must remain exact');
    record.sources[source.relativePath]=retain(bytes);
  }
  archive.cases[name]=record;
}
const packed=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9});
mkdirSync(out,{recursive:true});
writeFileSync(join(out,'capture.json.gz'),packed,{flag:'wx'});
const manifest={version:1,bytes:packed.length,sha256:sha(packed),parents};
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
