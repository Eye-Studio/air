import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {verifyAtmosphereQueryAttribution,verifyAtmosphereQueryReplay} from './atmosphere-query-attribution-evidence.mjs';

const [input,output,replayInput,...extraCases]=process.argv.slice(2),root=resolve(input),out=resolve(output),files={};
const names=['owner.json','stdout.log','stderr.log',...['input-settings.json','sun-sweep.json','prepared-status.json','fixture.json','source-provenance.json','global-relief.bin',
  'budget-canonical-atmosphere.wgsl','budget-candidate-atmosphere.wgsl','atmosphere-query-counters.wgsl','atmosphere-query-counter-labels.json',
  'atmosphere-query-counter-diagnostics.json','hdr-sun-0-horizon.json','hdr-sun-0-horizon-canonical.bin','hdr-sun-0-horizon-candidate.bin',
  'query-counters-sun-0-horizon.bin','query-counters-sun-0-horizon.json',
  'source-tools__helpers__atmosphere-query-counters.mjs','source-tools__helpers__atmosphere-budget-hdr.mjs','source-tools__rocket-rhi-frame-gpu.mjs'].map(n=>'probe/'+n)];
for(const n of names)files[n]=await readFile(join(root,n));
if(JSON.parse(files['probe/input-settings.json']).atmosphereQuerySamples)for(const n of [
  'atmosphere-query-sample-contract.json','query-samples-sun-0-horizon.bin','query-uniforms-sun-0-horizon.bin',
  'source-tools__helpers__atmosphere-query-samples.mjs'])files['probe/'+n]=await readFile(join(root,'probe',n));
const result=verifyAtmosphereQueryAttribution(n=>files[n],await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'));
const sha=b=>createHash('sha256').update(b).digest('hex'),archive={parents:[],blobs:{},cases:{attribution:{files:{}}}};
function add(caseName,entries){archive.cases[caseName]??={files:{}};for(const[name,b]of Object.entries(entries)){const hash=sha(b);archive.blobs[hash]={bytes:b.length,base64:b.toString('base64')};archive.cases[caseName].files[name]={bytes:b.length,sha256:hash};}}
add('attribution',files);let replayResult;
if(replayInput){
  const rf={};for(const n of ['owner.json','stdout.log','stderr.log',...['input.bin','expected.bin','actual.bin','expected-records.bin','actual-records.bin','uniforms.bin','field.bin','replay.wgsl','diagnostics.json','report.json'].map(n=>'probe/'+n)])rf[n]=await readFile(join(resolve(replayInput),n));
  replayResult=verifyAtmosphereQueryReplay(n=>files[n],n=>rf[n],await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'));add('replay',rf);
}
for(const spec of extraCases){
  const at=spec.indexOf('='),name=spec.slice(0,at),dir=resolve(spec.slice(at+1));
  if(at<1||!/^[a-z0-9-]+$/.test(name)||archive.cases[name])throw Error('Unique case=directory required');
  const entries={};let total=0;
  async function walk(prefix=''){
    for(const e of await readdir(join(dir,prefix),{withFileTypes:true})){
      const n=prefix?prefix+'/'+e.name:e.name;
      if(e.isDirectory())await walk(n);else if(e.isFile()){
        const b=await readFile(join(dir,n));total+=b.length;if(total>64*1024*1024||Object.keys(entries).length>=500)throw Error('Supplemental case exceeds evidence cap');entries[n]=b;
      }
    }
  }
  await walk();add(name,entries);
}
const bytes=gzipSync(JSON.stringify(archive),{level:9}),manifest={bytes:bytes.length,sha256:sha(bytes),parents:[],result,...(replayResult?{replayResult}:{})};
await mkdir(out);await writeFile(join(out,'capture.json.gz'),bytes,{flag:'wx'});await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
