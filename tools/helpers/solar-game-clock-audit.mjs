import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {createSolarCycleLifecycle} from '../../engine/render/solar-cycle-lifecycle.mjs';

/** CPU source audit: a changing keyed Sun subset alone prevents exact reuse. */
export function auditSolarGameClock({appSource,hudSource,uniformSource,projection,frames=120,observe=null}){
 assert.ok(Number.isSafeInteger(frames)&&frames>=24&&frames<=240);
 assert.ok(observe===null||typeof observe==='function');
 assert.ok([40,41,42].every(i=>projection.words.includes(i)),'Actual source projection must retain Sun direction');
 const start=appSource.indexOf('  const skyRotation = skyRotationFromDate(simulationDate);');
 const end=appSource.indexOf('  const renderOrigin =',start);assert.ok(start>0&&end>start);
 const derive=new Function('skyRotationFromDate','simulationDate','sunElevation','sunAzimuth',
  appSource.slice(start,end)+'return {sunDir,skyRotation};');
 const advanceLine=appSource.match(/simulationDate = new Date\(simulationDate\.getTime\(\) \+ dt \* timeScale \* 1000\);/);
 assert.ok(advanceLine);assert.match(appSource,/let timeScale = 1;/);
 const advance=new Function('simulationDate','dt','timeScale',advanceLine[0]+'return simulationDate;');
 for(const [lane,axis]of [[40,'x'],[41,'y'],[42,'z']])
  assert.ok(uniformSource.includes(`uniformData[${lane}] = frame.sunDir.${axis};`));
 const scope=vm.createContext({window:{}});vm.runInContext(hudSource,scope);
 const results=[];
 for(const timeScale of [1,0]){
  const cycle=createSolarCycleLifecycle(),keys=new Set();let date=new Date('2026-11-14T12:00:00Z'),resets=0,reused=0,maxPhase=0;
  for(let i=0;i<frames;i++){
   date=advance(date,1/60,timeScale);
   const {sunDir}=derive(scope.window.EngineHud.skyRotationFromDate,date,35,120);
   const values=new Float32Array([sunDir.x,sunDir.y,sunDir.z]);
   observe?.({timeScale,frame:i,sunDirection:sunDir});
   const key=new Uint8Array(values.buffer),token=cycle.prepare(key);
   keys.add(Array.from(new Uint32Array(values.buffer)).join(','));
   resets+=Number(token.reset);reused+=Number(token.reuse);maxPhase=Math.max(maxPhase,token.phase);cycle.commit(token);
  }
  cycle.dispose();results.push({timeScale,frames,distinctSunKeys:keys.size,resets,reused,maxPhase});
 }
 return {sources:Object.fromEntries(Object.entries({app:appSource,hud:hudSource,uniforms:uniformSource})
  .map(([name,source])=>[name,createHash('sha256').update(source).digest('hex')])),results,
  scope:'CPU exact game-source clock/Sun subset plus actual lifecycle; all other inputs held ideal/stable. Not browser/GPU/FPS evidence.'};
}
