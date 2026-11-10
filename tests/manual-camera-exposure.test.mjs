import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createEngineVmHost,loadEngineScripts} from '../native/tools/earth-terrain-assets.mjs';

const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start=source.indexOf('  if (!autoISO) {');
const end=source.indexOf('  } else {',start);
assert.ok(start>=0&&end>start);
const step=new vm.Script('{'+source.slice(start+'  if (!autoISO) {'.length,end)+'}');
const host=createEngineVmHost();loadEngineScripts(host.context,['world.js']);
const {expApproach,cameraFocalMmFromFov}=host.window.EngineWorld;

function simulate(fStop,{iso=100,hz=60,seconds=10}={}){
  const state={virtualFStop:fStop,virtualISO:iso,virtualFocalMm:0,virtualApertureMm:0,
    currentExposure:0,effectiveFov:60,apertureSlider:{value:String((22-fStop)/21*100)},
    expApproach,cameraFocalMmFromFov,dt:1/hz,Math};
  const context=vm.createContext(state);
  for(let i=0;i<hz*seconds;i++)step.runInContext(context);
  return state;
}

test('actual manual camera branch uses fixed ISO100 with inverse-square aperture exposure',()=>{
  for(const fStop of [1,2.8,5.6,11,22]){
    const state=simulate(fStop);
    assert.ok(Math.abs(state.virtualISO-100)<1e-10);
    assert.ok(Math.abs(state.currentExposure-(5.6/fStop)**2)<1e-9);
    assert.ok(Math.abs(state.virtualApertureMm-state.virtualFocalMm/fStop)<1e-9);
  }
  assert.ok(Math.abs(simulate(2.8).currentExposure/simulate(5.6).currentExposure-4)<1e-9);
});

test('manual camera settles independently of previous automatic ISO and frame rate',()=>{
  for(const hz of [30,60,144])for(const iso of [25,100,3200,51200]){
    const state=simulate(5.6,{hz,iso});
    assert.ok(Math.abs(state.virtualISO-100)<1e-9);
    assert.ok(Math.abs(state.currentExposure-1)<1e-10);
  }
});
