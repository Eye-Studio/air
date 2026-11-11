import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyPointZeroAngle} from './point-zero-angle-evidence.mjs';

const[input,capture,output,failed]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
for(const n of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[n]=await readFile(join(root,n));
const historical=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]),parent=n=>readFile(join(resolve(capture),'probe',n));
const result=verifyPointZeroAngle(n=>files[n],{field:await parent('global-relief.bin'),uniforms:await parent('query-uniforms-sun-0-horizon.bin'),records:await parent('query-samples-sun-0-horizon.bin'),
  canonicalSource:(await parent('budget-candidate-atmosphere.wgsl')).toString(),selectorSource:await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),
  historicalActual:historical.blob(historical.archive.cases.composed.files['probe/actual.bin'])});
if(failed)for(const n of ['owner.json','stdout.log','stderr.log','probe/report.json','probe/sources.json'])files['failed/'+n]=await readFile(join(resolve(failed),n));
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{angle:{files:{}}}};
for(const[n,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.angle.files[n]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
