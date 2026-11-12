import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyReliefSplit} from './relief-split-evidence.mjs';
import {verifyCanonicalRayDiagnostic} from './relief-canonical-rays-evidence.mjs';
const[input,output]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
for(const n of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[n]=await readFile(join(root,n));
const canonicalGraph=JSON.parse(files['probe/report.json']).canonicalGraph===true;
const canonicalRayDiagnostic=JSON.parse(files['probe/report.json']).canonicalRayDiagnostic!==undefined;
const portableAngles=JSON.parse(files['probe/report.json']).portableAngles===true;
const e=loadRocketEvidence(new URL('../docs/evidence/'+(portableAngles?'relief-portable-full-mix-20261112':canonicalGraph?'relief-canonical-field-20261112':'relief-field-gpu-20261112')+'/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),ref=n=>e.blob(e.archive.cases.field.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const result=verifyReliefSplit(n=>files[n],{field:parent('global-relief.bin'),uniform:ref('uniform.bin'),originalContexts:ref('contexts.json'),reference:ref('actual.bin'),canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),canonicalGraph,canonicalRayDiagnostic,portableAngles});
if(canonicalRayDiagnostic)result.rayDiagnostic=verifyCanonicalRayDiagnostic(n=>files[n],{rawRays:parent('query-samples-sun-0-horizon.bin'),bases:JSON.parse(ref('bases.json')),portableAngles});
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{split:{files:{}}}};
for(const[n,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.split.files[n]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
