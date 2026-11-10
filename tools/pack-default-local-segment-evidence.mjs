import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {boundDefaultLocalRelief} from './research/default-local-segment.mjs';

const [input,destination]=process.argv.slice(2);
assert.ok(input&&destination,'Expected owned result folder and new archive folder');
const root=resolve(input),out=resolve(destination),entries={};
const read=async name=>{const bytes=await readFile(join(root,name));entries[name]=bytes;return bytes;};
const owner=JSON.parse(await read('owner.json'));
assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
const report=JSON.parse(await read('probe/report.json'));
assert.equal(report.variant,'default-segment-cost');assert.equal(report.passed,true);
assert.deepEqual(report.errors,[]);assert.equal(report.records.length,32);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
for(const [name,pin]of Object.entries(report.pins)){
  assert.ok(name&&!name.includes('/')&&!name.includes('\\')&&!name.includes('..'));
  const bytes=await read('probe/'+name);
  assert.equal(bytes.length,pin.bytes,name);assert.equal(sha(bytes),pin.sha256,name);
}
const params=JSON.parse(entries['probe/direct-params.json']);
const h=await loadRayTransport('direct');
const baseline=h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray),params);
const candidate=boundDefaultLocalRelief(baseline,{functionRange:h.builder.functionRange});
for(const [name,graph]of Object.entries({baseline,candidate})){
  assert.deepEqual(JSON.parse(entries['probe/'+name+'-manifest.json']),JSON.parse(JSON.stringify(graph.manifest)));
  for(const stage of h.manifest.DIRECT_TRANSPORT_STAGES)
    assert.equal(entries[`probe/${name}-${stage.id}.wgsl`].toString(),graph.files[stage.file]);
}
const median=values=>{const s=[...values].sort((a,b)=>a-b);return(s[1]+s[2])/2;};
const costs=[];
for(const mode of [0,2,3,-1]){
  const expected=entries[`probe/mode-${mode}-baseline-0.bin`];
  assert.equal(expected.length,report.width*report.height*8);
  for(const name of ['baseline','candidate'])for(let sample=0;sample<4;sample++){
    const bytes=entries[`probe/mode-${mode}-${name}-${sample}.bin`];
    assert.deepEqual(bytes,expected);
    const records=report.records.filter(row=>row.mode===mode&&row.name===name&&row.sample===sample);
    assert.equal(records.length,1);assert.equal(records[0].exact,true);
    const ticks=entries[`probe/mode-${mode}-${name}-${sample}-timestamps.bin`];
    assert.equal(ticks.length,16);
    const ms=Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6;
    assert.ok(ms>0&&Number.isFinite(ms));assert.equal(records[0].gpuMs,ms);
  }
  const a=median(report.records.filter(r=>r.mode===mode&&r.name==='baseline').map(r=>r.gpuMs));
  const b=median(report.records.filter(r=>r.mode===mode&&r.name==='candidate').map(r=>r.gpuMs));
  costs.push({mode,baselineMs:a,candidateMs:b,passed:b<=a*1.10+.15});
}
assert.ok(JSON.parse(entries['probe/local-light-witness.json']).headlampWitnessChannels>100);
const summary={scope:report.scope,exactImages:32,costs,costPassed:costs.every(c=>c.passed),
  limits:['Controlled ETOPO-v1 Earth frame; no character/post/presentation',
    'No detailed-point or actual line-light GPU qualification','Chrome workloads remain active; not whole-game FPS',
    'Research transformer only; no runtime activation or deployment']};
entries['summary.json']=Buffer.from(JSON.stringify(summary,null,2));
await mkdir(out);
const archive=Buffer.from(zipSync(entries,{level:9}));
await writeFile(join(out,'qualification.zip'),archive,{flag:'wx'});
await writeFile(join(out,'summary.json'),JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)},null,2),{flag:'wx'});
console.log(JSON.stringify({...summary,archiveBytes:archive.length,archiveSha256:sha(archive)}));
