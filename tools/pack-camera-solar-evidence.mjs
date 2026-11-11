import assert from 'node:assert/strict';
import {readFileSync,readdirSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

const sha=b=>createHash('sha256').update(b).digest('hex');
assert.ok(process.argv.length===2||process.argv.length===3&&['--demand','--cost'].includes(process.argv[2]));
const cost=process.argv[2]==='--cost',demand=cost||process.argv[2]==='--demand';
const out='docs/evidence/'+(cost?'camera-solar-cost-20261111':demand?'camera-solar-demand-20261111':'camera-solar-metadata-20261111');
const parentRefs=[
  ['rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
  ['atmosphere-query-budget-20261111/capture.json.gz','1978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb'],
  ...(demand?[['camera-solar-metadata-20261111/capture.json.gz','4d53e5159e0401a9f75978a2ff2f46384e6ef3606d66a3cefb81595ffbc56751']]:[]),
  ...(cost?[['camera-solar-demand-20261111/capture.json.gz','0f3603d414f26d3873edc77e8fad3db4141fa90660a5f438a9d62270585faf49']]:[]),
];
const known=new Set(),parents=[];
for(const [path,hash]of parentRefs){
  const bytes=readFileSync(join('docs/evidence',path));assert.equal(sha(bytes),hash);
  parents.push({archive:'../'+path,sha256:hash,bytes:bytes.length});
  for(const key of Object.keys(JSON.parse(gunzipSync(bytes)).blobs))known.add(key);
}
const archive={version:1,parents,cases:{},blobs:{}};
const retain=bytes=>{
  const key=sha(bytes);if(!known.has(key))archive.blobs[key]={bytes:bytes.length,base64:bytes.toString('base64')};
  return {sha256:key,bytes:bytes.length};
};
function walk(root,prefix=''){
  return readdirSync(join(root,prefix),{withFileTypes:true}).flatMap(e=>{
    const path=prefix?prefix+'/'+e.name:e.name;return e.isDirectory()?walk(root,path):[path];
  });
}
for(const [name,folder]of cost?[
  ['full-frame-cost-policy','rocket-camera-solar-cost-fullframe-rhi-gpu-20261111'],
]:demand?[
  ['full-frame-primary-demand','rocket-camera-solar-demand-fullframe-rhi-gpu-20261111'],
]:[
  ['setup-localhost-failed','rocket-camera-solar-fullframe-rhi-gpu-20261111'],
  ['setup-vm-failed','rocket-camera-solar-lan-fullframe-rhi-gpu-20261111'],
  ['full-frame-abbaab','rocket-camera-solar-host-fixed-fullframe-rhi-gpu-20261111'],
]){
  const root=resolve('.air-agents',folder),record={files:{},sources:{}};
  for(const path of walk(root))record.files[path]=retain(readFileSync(join(root,path)));
  const provenance=join(root,'probe/source-provenance.json');
  if(existsSync(provenance))for(const source of JSON.parse(readFileSync(provenance)).files){
    const bytes=readFileSync(source.path);assert.equal(sha(bytes),source.sha256,'Captured renderer source must remain exact');
    record.sources[source.relativePath]=retain(bytes);
  }
  archive.cases[name]=record;
}
const packed=gzipSync(Buffer.from(JSON.stringify(archive)),{level:9});mkdirSync(out,{recursive:true});
writeFileSync(join(out,'capture.json.gz'),packed,{flag:'wx'});
const manifest={version:1,bytes:packed.length,sha256:sha(packed),parents};
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
