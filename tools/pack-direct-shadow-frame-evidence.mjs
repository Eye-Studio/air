import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {summarizeDirectShadowFrameTiming} from './helpers/direct-shadow-frame-timing.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';

export async function qualify(directory) {
  return qualifyRead(name=>readFile(join(directory,name)));
}

export async function qualifyRead(read) {
  const report=JSON.parse(await read('report.json')),owner=JSON.parse(await read('owner.json'));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(owner.passed,true);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.width,320);assert.equal(report.height,192);
  for(const [name,pin] of Object.entries(report.pins)){
    const bytes=await read(name);assert.equal(bytes.length,pin.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  const byMode=new Map();
  for(const record of report.records){
    const prefix=`mode-${record.mode}-${record.name}-${record.sample}`;
    const ticks=await read(prefix+'-timestamps.bin');assert.equal(ticks.length,16);
    const ms=Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6;
    assert.equal(ms,record.gpuMs,'GPU cost must reconstruct from raw timestamps');
    const bytes=await read(prefix+'.bin');assert.equal(bytes.length,320*192*8);
    let positive=0;
    for(let i=0;i<320*192;i++)for(let c=0;c<4;c++){
      const v=decodeHalf(bytes.readUInt16LE(i*8+c*2));assert.ok(Number.isFinite(v)&&v>=0);
      if(c===3)assert.equal(v,1);else if(v>1e-5)positive++;
    }
    assert.equal(positive,record.positive);
    if(byMode.has(record.mode))assert.deepEqual(bytes,byMode.get(record.mode));else byMode.set(record.mode,bytes);
  }
  let headlampWitnessChannels=0;
  for(let i=0;i<320*192;i++)for(let c=0;c<3;c++)
    if(byMode.get(0).readUInt16LE(i*8+c*2)!==byMode.get(-1).readUInt16LE(i*8+c*2))headlampWitnessChannels++;
  assert.ok(headlampWitnessChannels>100);
  assert.equal(JSON.parse(await read('local-light-witness.json')).headlampWitnessChannels,headlampWitnessChannels);
  const witnesses=JSON.parse(await read('witnesses.json'));
  assert.equal(witnesses.passed,true);assert.ok(witnesses.skyPixels>0&&witnesses.floorPixels>100&&witnesses.matchedHousePixels>0);
  if(report.variant==='dispatch')for(const profile of report.stageProfiles){
    const ticks=await read(profile.name+'-stage-profile.bin');assert.equal(ticks.length,profile.stages.length*16);
    assert.equal(profile.stages.length,20);
    for(const [i,stage]of profile.stages.entries()){
      const ms=Number(ticks.readBigUInt64LE(i*16+8)-ticks.readBigUInt64LE(i*16))/1e6;
      assert.equal(stage.ms,ms);assert.ok(Number.isFinite(ms)&&ms>=0);
    }
  }
  return {headlampWitnessChannels,witnesses,timing:summarizeDirectShadowFrameTiming(report.records),
    compiles:report.compiles,stageProfiles:report.stageProfiles??[],scope:report.scope,
    promotionAccepted:false,limits:'Timing budget arithmetic alone does not prove GPU isolation or ordinary scene acceptance'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [source,destination]=process.argv.slice(2),directory=resolve(source),out=resolve(destination);
  const summary=await qualify(directory);await mkdir(out,{recursive:true});
  const files={};for(const name of await readdir(directory))files[name]=new Uint8Array(await readFile(join(directory,name)));
  files['summary.json']=new TextEncoder().encode(JSON.stringify(summary,null,2));
  const archive=zipSync(files,{level:6});
  await writeFile(join(out,'qualification.zip'),archive,{flag:'wx'});
  console.log(JSON.stringify({bytes:archive.length,sha256:createHash('sha256').update(archive).digest('hex'),summary},null,2));
}
