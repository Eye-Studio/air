import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {verifyCharacterRootQueryEvidence,verifyCharacterRootGuardEvidence} from './character-root-query-evidence.mjs';

const [input,output]=process.argv.slice(2),root=resolve(input),out=resolve(output);
const read=n=>readFile(join(root,n));
const files={};
async function walk(dir=''){
  for(const e of await readdir(join(root,dir),{withFileTypes:true})){
    const p=dir?dir+'/'+e.name:e.name;
    if(e.isDirectory())await walk(p);else files[p]=await read(p);
  }
}
await walk();
const verify=JSON.parse(files['probe/report.json']).guardsOnly?verifyCharacterRootGuardEvidence:verifyCharacterRootQueryEvidence;
const result=verify(n=>files[n],await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex');
const archive={parents:[],blobs:{},cases:{query:{files:{}}}};
for(const [name,b]of Object.entries(files)){
  const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.query.files[name]={bytes:b.length,sha256:hash};
}
const bytes=gzipSync(JSON.stringify(archive),{level:9});await mkdir(out);
await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});
const manifest={sha256:sha(bytes),bytes:bytes.length,parents:[],result};
await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
