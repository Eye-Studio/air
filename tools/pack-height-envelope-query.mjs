import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyHeightEnvelopeQuery} from './height-envelope-query-evidence.mjs';
const[input,capture,output,failed]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
for(const n of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[n]=await readFile(join(root,n));
const result=verifyHeightEnvelopeQuery(n=>files[n],{field:await readFile(join(resolve(capture),'probe/global-relief.bin'))});
if(failed)for(const n of ['owner.json','stdout.log','stderr.log','probe/diagnostics.json','probe/report.json','probe/sources.json'])files['failed/'+n]=await readFile(join(resolve(failed),n));
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{hierarchy:{files:{}}}};
for(const[n,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.hierarchy.files[n]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
