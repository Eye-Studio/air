import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyPointGpuBounds} from './point-gpu-bounds-evidence.mjs';
const[input,output]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
for(const n of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[n]=await readFile(join(root,n));
const e=loadRocketEvidence(new URL('../docs/evidence/point-coordinate-envelope-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const result=verifyPointGpuBounds(n=>files[n],{originalContexts:e.blob(e.archive.cases.point.files['probe/contexts.json']),historicalActual:e.blob(e.archive.cases.point.files['probe/actual.bin']),
  canonicalSource:p.blob(p.archive.cases.attribution.files['probe/budget-candidate-atmosphere.wgsl']).toString(),selectorSource:await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')});
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{bounds:{files:{}}}};
for(const[n,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.bounds.files[n]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
