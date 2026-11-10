import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {zipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createSecondaryWaterAirFixture} from './helpers/secondary-water-air-fixture.mjs';
import {assertGpuBufferEqual} from './helpers/gpu-buffer-equality.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

export async function verifySecondaryWaterAirEvidence(read){
  const owner=JSON.parse(await read('owner.json')),report=JSON.parse(await read('probe/report.json'));
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  for(const [name,pin]of Object.entries(report.pins)){
    assert.match(name,/^[\w.-]+$/);const bytes=await read('probe/'+name);
    assert.equal(bytes.length,pin.bytes);assert.equal(sha(bytes),pin.sha256);
  }
  const fixture=await createSecondaryWaterAirFixture();
  assert.deepEqual(JSON.parse(await read('probe/cases.json')),fixture.cases);
  assert.deepEqual(JSON.parse(await read('probe/canonical.json')),fixture.canonical);
  for(const [name,source]of Object.entries(fixture.sources))assert.equal((await read('probe/'+name+'.wgsl')).toString(),source);
  const results={};let changed=0,beer=0,black=0;
  for(const c of fixture.cases){
    results[c.name]={};const frames=fixture.frames(c);
    for(const name of Object.keys(fixture.sources)){
      const frame=name==='reference'?frames.reference:frames.actual;
      assertGpuBufferEqual(await read('probe/'+c.name+'-'+name+'-frame.bin'),Buffer.from(frame.buffer));
      const bytes=await read('probe/'+c.name+'-'+name+'.bin');assert.equal(bytes.length,32);
      const values=Array.from({length:8},(_,i)=>bytes.readFloatLE(i*4));
      assert.ok(values.every(v=>Number.isFinite(v)&&v>=0));assert.equal(values[3],1);assert.equal(values[7],1);
      results[c.name][name]=values;
    }
    const {original,corrected,reference}=results[c.name];
    assert.deepEqual(corrected.slice(0,4),reference.slice(0,4));
    const differs=corrected.slice(0,3).some((v,i)=>v!==original[i]);
    assert.equal(differs,c.changed??false,c.name);if(differs)changed++;
    if(c.status!==undefined){
      assert.deepEqual(corrected.slice(0,3),[0,0,0]);black++;continue;
    }
    if(!c.apply||c.air===0||c.referenceApply===0){
      const path=c.waterPath+((c.exiting??0)>0.5?(c.t??1):0);
      for(let i=0;i<3;i++){
        const expected=reference[4+i]*Math.exp(-Math.fround([.2,.06,.02][i])*path);
        assert.ok(Math.abs(corrected[i]-expected)<=1e-7+Math.abs(expected)*2e-6,c.name+' Beer channel '+i);
      }
      beer++;
    }
  }
  assert.deepEqual(results,report.results);assert.equal(changed,6);assert.equal(black,1);assert.equal(beer,8);
  return {cases:fixture.cases.map(c=>c.name),changed,beer,black,scope:report.scope};
}

async function pack(root,out){
  const read=name=>readFile(join(root,name)),summary=await verifySecondaryWaterAirEvidence(read);
  const report=JSON.parse(await read('probe/report.json')),files={};
  for(const name of ['owner.json','probe/report.json',...Object.keys(report.pins).map(name=>'probe/'+name)])files[name]=await read(name);
  files['summary.json']=Buffer.from(JSON.stringify(summary));const archive=Buffer.from(zipSync(files,{level:9}));
  await mkdir(out);await writeFile(join(out,'gpu.zip'),archive,{flag:'wx'});
  const receipt={...summary,archiveBytes:archive.length,archiveSha256:sha(archive)};
  await writeFile(join(out,'summary.json'),JSON.stringify(receipt,null,2),{flag:'wx'});console.log(JSON.stringify(receipt));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [root,out]=process.argv.slice(2);assert.ok(root&&out);await pack(resolve(root),resolve(out));
}
