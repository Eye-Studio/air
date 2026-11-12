import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyReliefFieldGpu} from './relief-field-gpu-evidence.mjs';
const[input,output,failed]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
for(const n of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[n]=await readFile(join(root,n));
const e=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const old=n=>e.blob(e.archive.cases.composed.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
const rawReport=JSON.parse(files['probe/report.json']);
if(rawReport.envelopeCover!==undefined&&rawReport.envelopeCover!==true)throw Error('Malformed cover mode marker');
const envelopeCover=rawReport.envelopeCover===true;
if(rawReport.canonicalGraph!==undefined&&rawReport.canonicalGraph!==true)throw Error('Malformed canonical graph marker');
const canonicalGraph=rawReport.canonicalGraph===true;
if(rawReport.portableAngles!==undefined&&rawReport.portableAngles!==true)throw Error('Malformed portable-angle policy');
const portableAngles=rawReport.portableAngles===true;
const reference=envelopeCover?loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]):null;
const result=verifyReliefFieldGpu(n=>files[n],{field:parent('global-relief.bin'),uniform:parent('query-uniforms-sun-0-horizon.bin'),originalContexts:old('contexts.json'),historicalActual:old('actual.bin'),
  canonicalSource:parent('budget-candidate-atmosphere.wgsl').toString(),selectorSource:await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),canonicalGraph,portableAngles,
  ...(envelopeCover?{envelopeCover:true,referenceBounds:reference.blob(reference.archive.cases.field.files['probe/actual.bin']),referenceArchiveSha256:reference.manifest.sha256}:{})});
if(failed)for(const n of ['owner.json','stdout.log','stderr.log'])files['failed/'+n]=await readFile(join(resolve(failed),n));
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{field:{files:{}}}};
for(const[n,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.field.files[n]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result,
  ...(envelopeCover?{mode:portableAngles?'portable-full-mix-cover-diagnostic':canonicalGraph?'canonical-cover-field-diagnostic':'cover-field-diagnostic',referenceArchiveSha256:reference.manifest.sha256}:{})};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(manifest));
