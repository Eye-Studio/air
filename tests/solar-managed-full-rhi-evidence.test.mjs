import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('managed full-RHI canonical-primary archive converges and matches displayed reference',()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-full-rhi-20261114/gpu.zip',import.meta.url)));
 const json=name=>JSON.parse(Buffer.from(archive[name]));
 const owner=json('owner.json'),report=json('managed-history-rhi.json'),contract=json('solar-history-contract.json');
 assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
 assert.equal(report.passed,true);assert.equal(report.defaultActivated,false);assert.deepEqual(report.errors,[]);
 assert.deepEqual(report.diagnostics,[]);assert.deepEqual(report.status,{pending:false,waiting:false,failed:false});
 assert.equal(report.tokens.length,14);
 for(let i=0;i<14;i++)assert.deepEqual(report.tokens[i],{phase:Math.min(i,11),reset:i===0,reuse:i>=12});
 assert.deepEqual(contract.target,{width:512,height:320,displayWidth:1024,displayHeight:640});
 const candidate=Buffer.from(archive['managed-primary-candidate.rgba']);
 assert.equal(candidate.length,1024*640*4);assert.deepEqual(candidate,Buffer.from(archive['managed-primary-canonical.rgba']));
 assert.equal(report.gpu.length,15);assert.ok(report.gpu.every(r=>r.gpuFrameMs>0&&Number.isFinite(r.gpuFrameMs)));
 const driver=Buffer.from(archive['source-tools__rocket-rhi-frame-gpu.mjs']).toString();
 assert.match(driver,/frame.rasterRigidPending=false/);assert.match(driver,/includeRigid=false/);
 assert.match(report.scope,/raster Rocket deliberately excluded/);
});
