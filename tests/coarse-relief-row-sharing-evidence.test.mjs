import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
test('retains failed historical-pin setup and recomputes rejected full-stage compile cost',async()=>{
  const bytes=await readFile(new URL('../docs/evidence/coarse-relief-row-sharing-compile-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes),'848fd0aa345e62045da91860895573c5f13719142758431ed76937e3fe45ed35');
  const files=unzipSync(bytes),b=name=>Buffer.from(files[name]),json=name=>JSON.parse(b(name));
  const failed='coarse-relief-row-sharing-specular-20261116/';
  assert.equal(json(failed+'owner.json').code,1);
  assert.match(b(failed+'stderr.log').toString(),/Must reproduce canonical source/);
  const root='coarse-relief-row-sharing-specular-current-20261116/';
  assert.equal(json(root+'owner.json').code,0);
  const report=json(root+'probe/report.json');assert.deepEqual(report.errors,[]);
  for(const row of report.records){
    assert.equal(sha(b(root+'probe/'+row.label+'.wgsl')),row.sha256);
    assert.deepEqual(json(root+'probe/'+row.label+'-diagnostics.json'),[]);
  }
  assert.equal(report.canonicalMs,report.records[0].moduleMs+report.records[0].pipelineMs);
  assert.equal(report.candidateTotalMs,report.records[1].moduleMs+report.records[1].pipelineMs);
  assert.ok(report.candidateTotalMs>report.canonicalMs);
  assert.equal(report.enabledLimits.maxStorageBuffersPerShaderStage,8);
});
test('recomputes actual coarse sampler GPU equality and controls for v3/v4 packets',async()=>{
  const bytes=await readFile(new URL('../docs/evidence/coarse-relief-row-sharing-gpu-20261116.zip',import.meta.url));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes),'e1fb6098efbd951c3d51a4df682794b33310bd9f6bd953a6e6a7c3188a7447c7');
  const files=unzipSync(bytes),root='coarse-relief-row-sharing-20261116/';
  const b=name=>Buffer.from(files[root+name]),json=name=>JSON.parse(b(name));
  const owner=json('owner.json'),report=json('probe/report.json');
  assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(report.passed,true);assert.match(report.scope,/no root\/full-frame\/compile-speed/);
  for(const [name,pin]of Object.entries(report.pins)){
    const data=b('probe/'+name);assert.equal(data.length,pin.bytes);assert.equal(sha(data),pin.sha256);
  }
  assert.deepEqual(report.results.map(row=>row.version),[3,4]);
  for(let i=0;i<2;i++){
    const row=report.results[i],input=b(`probe/input-${i}.bin`),output=b(`probe/output-${i}.bin`);
    const field=b(`probe/field-${i}.bin`);
    assert.equal(field.readFloatLE(0),row.version);assert.equal(input.length,65440*16);
    assert.equal(output.length,input.length);assert.deepEqual(row.errors,[]);assert.deepEqual(row.diagnostics,[]);
    let changed=0,nonzero=0,poles=0,wrapped=0;
    for(let offset=0;offset<output.length;offset+=16){
      assert.equal(output.readUInt32LE(offset),output.readUInt32LE(offset+4));
      assert.ok(Number.isFinite(output.readFloatLE(offset)));assert.equal(output.readFloatLE(offset+12),0);
      if(output.readUInt32LE(offset)!==output.readUInt32LE(offset+8))changed++;
      if(output.readFloatLE(offset)!==0)nonzero++;
      if(Math.abs(input.readFloatLE(offset))===90)poles++;
      if(Math.abs(input.readFloatLE(offset+4))>180)wrapped++;
    }
    assert.equal(changed,row.changedControl);assert.equal(nonzero,row.nonzero);
    assert.ok(changed>64000&&poles>700&&wrapped>0);
  }
});
