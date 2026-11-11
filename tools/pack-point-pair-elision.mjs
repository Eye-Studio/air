import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyPointPairElision} from './point-pair-elision-evidence.mjs';

const[scalar,query,capture,reference,output]=process.argv.slice(2),files={};
for(const[role,root]of [['scalar',resolve(scalar)],['query',resolve(query)]])
  for(const n of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[role+'/'+n]=await readFile(join(root,n));
const parent=n=>readFile(join(resolve(capture),'probe',n));
const result=verifyPointPairElision(n=>files[n],{plain:(await parent('budget-candidate-atmosphere.wgsl')).toString(),instrumented:(await parent('atmosphere-query-counters.wgsl')).toString(),
  uniforms:await parent('query-uniforms-sun-0-horizon.bin'),field:await parent('global-relief.bin'),records:await parent('query-samples-sun-0-horizon.bin'),selectorSource:await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),
  referenceInput:await readFile(join(resolve(reference),'probe/input.bin')),referenceActual:await readFile(join(resolve(reference),'probe/actual.bin'))});
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{elision:{files:{}}}};
for(const[n,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.elision.files[n]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result},out=resolve(output);
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
