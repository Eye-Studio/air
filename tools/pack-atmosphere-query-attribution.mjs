import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyAtmosphereQueryAttribution} from './atmosphere-query-attribution-evidence.mjs';

const [input,output]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
const names=['owner.json','stdout.log','stderr.log',...['input-settings.json','sun-sweep.json','prepared-status.json','fixture.json','source-provenance.json','global-relief.bin',
  'budget-canonical-atmosphere.wgsl','budget-candidate-atmosphere.wgsl','atmosphere-query-counters.wgsl','atmosphere-query-counter-labels.json',
  'atmosphere-query-counter-diagnostics.json','hdr-sun-0-horizon.json','hdr-sun-0-horizon-canonical.bin','hdr-sun-0-horizon-candidate.bin',
  'query-counters-sun-0-horizon.bin','query-counters-sun-0-horizon.json',
  'source-tools__helpers__atmosphere-query-counters.mjs','source-tools__helpers__atmosphere-budget-hdr.mjs','source-tools__rocket-rhi-frame-gpu.mjs'].map(n=>'probe/'+n)];
for(const n of names)files[n]=await readFile(join(root,n));
const result=verifyAtmosphereQueryAttribution(n=>files[n],await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{attribution:{files:{}}}};
for(const [name,b]of Object.entries(files)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases.attribution.files[name]={bytes:b.length,sha256:hash};}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
