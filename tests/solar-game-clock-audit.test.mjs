import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {auditSolarGameClock} from '../tools/helpers/solar-game-clock-audit.mjs';
import {createSolarHistorySession} from '../engine/render/solar-history-session.mjs';
test('actual game Sun progression prevents exact history reuse even with an ideal fixed camera',()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-raster-cost-rhi-20261114/gpu.zip',import.meta.url)));
 const contract=JSON.parse(Buffer.from(archive['solar-history-contract.json']));
 const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const result=auditSolarGameClock({appSource:source('env/browser/app.js'),hudSource:source('engine/hud.js'),
  uniformSource:source('rhi/webgpu-uniforms.js'),projection:contract.uniformProjection});
 assert.deepEqual(result.results,[{timeScale:1,frames:120,distinctSunKeys:120,resets:120,reused:0,maxPhase:0},
  {timeScale:0,frames:120,distinctSunKeys:1,resets:1,reused:108,maxPhase:11}]);
});
test('actual game-clock sequence does not launch a history compilation with zero reuse potential',async()=>{
 const archive=unzipSync(readFileSync(new URL('../docs/evidence/solar-managed-raster-cost-rhi-20261114/gpu.zip',import.meta.url)));
 const projection=JSON.parse(Buffer.from(archive['solar-history-contract.json'])).uniformProjection;
 const sessions=new Map(),prepares=new Map([[1,0],[0,0]]);
 for(const scale of [1,0])sessions.set(scale,createSolarHistorySession({rhi:{
  getCoreCompilationStatus:()=>({state:'ready'}),
  createAtmosphereSolarHistoryPass:async()=>{prepares.set(scale,prepares.get(scale)+1);return {isSourceCurrent:()=>true};},
  releaseAtmosphereSolarHistoryPass:async()=>{},
 }}));
 const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
 auditSolarGameClock({appSource:source('env/browser/app.js'),hudSource:source('engine/hud.js'),uniformSource:source('rhi/webgpu-uniforms.js'),projection,
  observe:({timeScale,sunDirection})=>sessions.get(timeScale).update({eligible:true,width:512,height:320,sourceKey:'actual-clock-audit',sunDirection})});
 for(let i=0;i<16;i++)await Promise.resolve();
 assert.equal(prepares.get(1),0);assert.equal(prepares.get(0),1);
 for(const session of sessions.values())await session.close();
});
