import assert from 'node:assert/strict';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {zipSync,unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {qualifyRead} from './pack-direct-shadow-frame-evidence.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifyDirectCostEvidence(read){
  const report=JSON.parse(await read('probe/report.json'));
  assert.equal(report.variant,'directional-cost');
  const owner=JSON.parse(await read('owner.json'));assert.equal(owner.code,0);
  const result=await qualifyRead(key=>read(key==='owner.json'?key:'probe/'+key));
  const original=await readFile(new URL('../docs/evidence/direct-shadow-frame-20261110/qualification.zip',import.meta.url));
  assert.equal(sha(original),'2fcb5cfa7e16a988d2be72c320f8ca9eb1a2ca15af830fdd2fa247cee7071810');
  const canonical=unzipSync(original);
  for(const binding of [0,1,2,3])assert.deepEqual(await read(`probe/primary-${binding}.bin`),Buffer.from(canonical[`primary-${binding}.bin`]));
  for(const record of report.records)
    assert.deepEqual(await read(`probe/mode-${record.mode}-${record.name}-${record.sample}.bin`),
      Buffer.from(canonical[`mode-${record.mode}-baseline-0.bin`]));
  assert.deepEqual(report.stageProfiles.map(p=>p.name),['baseline','candidate']);
  for(const profile of report.stageProfiles){
    const manifest=JSON.parse(await read(`probe/${profile.name}-manifest.json`));
    const schedule=manifest.executionStageIds??manifest.stageOrder.map(s=>'direct'+s[0].toUpperCase()+s.slice(1));
    assert.equal(profile.stages.length,schedule.length*2);
    const ticks=await read(`probe/${profile.name}-stage-profile.bin`);
    assert.equal(ticks.length,profile.stages.length*16);
    let total=0;
    for(const [i,stage]of profile.stages.entries()){
      assert.equal(stage.id,schedule[i%schedule.length]);assert.equal(stage.tile,Math.floor(i/schedule.length));
      const begin=ticks.readBigUInt64LE(i*16),end=ticks.readBigUInt64LE(i*16+8);
      assert.ok(end>=begin);const ms=Number(end-begin)/1e6;
      assert.ok(Number.isFinite(ms)&&ms>=0);assert.equal(ms,stage.ms);total+=ms;
    }
    assert.ok(Number.isFinite(total)&&total>0);
  }
  const spread=report.records.reduce((all,r)=>{
    const key=`${r.name}:${r.mode}`;(all[key]??=[]).push(r.gpuMs);return all;
  },{});
  return{...result,spread:Object.fromEntries(Object.entries(spread).map(([key,v])=>[key,{minMs:Math.min(...v),maxMs:Math.max(...v)}])),
    promotionAccepted:false,limits:'Interleaved complete Direct only, competing Chrome GPU load retained; no isolated FPS, startup or native-window acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,destination]=process.argv.slice(2);assert.ok(input&&destination);
  const root=resolve(input),read=key=>readFile(join(root,key));
  const summary=await verifyDirectCostEvidence(read),entries={},blobs={};
  for(const prefix of ['', 'probe/'])for(const name of await readdir(join(root,prefix))){
    if(!prefix&&!['owner.json','stdout.log','stderr.log','gpu-before.json','gpu-after.json'].includes(name))continue;
    const key=prefix+name,bytes=await read(key),hash=sha(bytes);
    entries[key]={sha256:hash,bytes:bytes.length};blobs['blobs/'+hash]=new Uint8Array(bytes);
  }
  blobs['index.json']=new TextEncoder().encode(JSON.stringify({version:1,entries,summary},null,2));
  const archive=zipSync(blobs,{level:6});await mkdir(resolve(destination),{recursive:true});
  await writeFile(join(resolve(destination),'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:sha(archive),summary},null,2));
}
