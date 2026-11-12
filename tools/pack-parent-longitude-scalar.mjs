import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {verifyParentLongitudeScalar} from './parent-longitude-scalar-evidence.mjs';
const [input,output]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
for(const name of ['owner.json','stdout.log','stderr.log',...(await readdir(join(root,'probe'))).map(n=>'probe/'+n)])files[name]=await readFile(join(root,name));
const upstream=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
const result=verifyParentLongitudeScalar(n=>files[n],{upstream,selectorSource:await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8')});
for(const name of ['tools/parent-longitude-scalar-gpu.mjs','tools/parent-longitude-scalar-evidence.mjs','shaders/webgpu/parent-zero-longitude-source.mjs',
  'engine/world/parent-finite-longitude-envelope.mjs','engine/world/parent-ray-coordinate-envelope.mjs','engine/world/composed-relief-envelope.mjs'])
  files['sources/'+name]=await readFile(new URL('../'+name,import.meta.url));
const parent={archive:relative(out,fileURLToPath(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/capture.json.gz',import.meta.url))).replaceAll('\\','/'),
  bytes:upstream.manifest.bytes,sha256:upstream.manifest.sha256};
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[parent],blobs:{},cases:{scalar:{files:{}}}};
for(const [name,bytes]of Object.entries(files)){
  const hash=sha(bytes);if(!upstream.archive.blobs[hash])archive.blobs[hash]={bytes:bytes.length,base64:bytes.toString('base64')};
  archive.cases.scalar.files[name]={bytes:bytes.length,sha256:hash};
}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[parent],result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
