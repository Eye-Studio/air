import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

for(const mode of ['unpacked','packed','warmup'])test(`${mode} atmosphere pass converges against canonical output`,()=>{
  const packed=mode!=='unpacked',current=mode==='warmup';
  const directory=current?'atmosphere-solar-history-pass-warmup-20261113':packed?'atmosphere-solar-history-pass-packed-20261113':'atmosphere-solar-history-pass-20261113';
  const files=unzipSync(readFileSync(new URL('../docs/evidence/'+directory+'/gpu.zip',import.meta.url)));
  const report=JSON.parse(Buffer.from(files['report.json']));
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.records.length,14);assert.equal(report.halfStepGate,1);
  let witnessedPartialDifference=false;
  for(const record of report.records) {
    const raw=Buffer.from(files[record.step+'.bin']);assert.equal(raw.length,1536);
    assert.equal(record.reset,record.step===0||record.step===13);
    assert.equal(record.reuse,record.step===12);
    let maximum=0;
    for(let y=0;y<3;y++)for(let x=0;x<2;x++)for(let channel=0;channel<4;channel++) {
      const offset=y*256+x*8+channel*2,a=raw.readUInt16LE(offset),b=raw.readUInt16LE(768+offset);
      assert.ok(a<0x7c00&&b<0x7c00);maximum=Math.max(maximum,Math.abs(a-b));
      if(channel===3){assert.equal(a,0x3c00);assert.equal(b,0x3c00);}
    }
    assert.equal(maximum,record.maxHalfSteps);
    if(record.step<11&&maximum>0)witnessedPartialDifference=true;
    if(current||record.step>=11)assert.ok(maximum<=report.halfStepGate);
  }
  assert.equal(witnessedPartialDifference,!current,'canonical warmup must not display biased partial estimates');
  if(current)assert.equal(report.warmup,'canonical');
  const lit=Buffer.from(files['12.bin']),sunless=Buffer.from(files['13.bin']);
  assert.notDeepEqual(lit.subarray(0,16),sunless.subarray(0,16),'Sun control affects actual output');
  const historical={
    'shaders/webgpu/atmosphere-solar-history.mjs':'50738a3e90779ee13de71a55c6e93c6680009269d077f84e58a68ee4ab41f284',
    'rhi/atmosphere-solar-history-pass.mjs':'858e8e7064da70e285c66bcded3b023d3a20bfcc589dd4ac954f6406e10d9a37',
    'tools/atmosphere-solar-history-pass-gpu.mjs':'6bbf28f620e18e30fec883c3306038bcf002df111bb430fbbb235896a28d3c26',
    'tools/helpers/atmosphere-solar-history-fixture.mjs':'46705a06bd707c770bc3994655dc59c575b14cc8440193618962c93ae97a9fa4',
  };
  const historicalPacked={...historical,
    'shaders/webgpu/atmosphere-solar-history.mjs':'14717ec4e07da7483ffd97401bb97a9855f0b8ec5b91914d39ce6d5ebec8303f',
    'rhi/atmosphere-solar-history-pass.mjs':'10f66caae249abe595ef5da8d26d84f39127ac0ef92709f998d6a5b238c026ee',
    'tools/atmosphere-solar-history-pass-gpu.mjs':'42d49f3ba86d2abc22483b5d3b8aac3e5e78a4264b8ec6336a57d9e23bc30b3a',
  };
  for(const path of Object.keys(historical)) {
    const executed=files[path.replaceAll('/','__')];
    if(current)assert.equal(Buffer.from(executed).toString().replaceAll('\r\n','\n'),
      readFileSync(new URL('../'+path,import.meta.url),'utf8').replaceAll('\r\n','\n'));
    else assert.equal(createHash('sha256').update(executed).digest('hex'),(packed?historicalPacked:historical)[path]);
  }
});
