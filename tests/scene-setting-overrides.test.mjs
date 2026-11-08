import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import {createSceneSettingOverrides} from '../env/browser/scene-setting-overrides.mjs';
const fixture=()=>{
  const dom=new JSDOM('<input id="sun" type="checkbox" checked><input id="atmosphere" type="checkbox" checked><select id="ambient"><option value="hemi">Hemi</option><option value="flat">Flat</option></select>');
  return {dom,document:dom.window.document,sun:dom.window.document.getElementById('sun'),atmosphere:dom.window.document.getElementById('atmosphere'),ambient:dom.window.document.getElementById('ambient')};
};
test('lab temporary values restore before forest reads shared controls, without preference events',()=>{
  const f=fixture();let changes=0;f.document.addEventListener('input',()=>changes++);f.document.addEventListener('change',()=>changes++);
  const owner=createSceneSettingOverrides([{element:f.sun,value:false},{element:f.atmosphere,value:false},{element:f.ambient,value:'flat'}]);
  assert.equal(f.sun.checked,false);assert.equal(f.atmosphere.checked,false);assert.equal(f.ambient.value,'flat');assert.equal(changes,0);
  owner.restore();owner.restore();assert.equal(f.sun.checked,true);assert.equal(f.atmosphere.checked,true);assert.equal(f.ambient.value,'hemi');assert.equal(changes,0);f.dom.window.close();
});
test('explicit user choices survive exit, including an original disabled atmosphere',()=>{
  const f=fixture();f.atmosphere.checked=false;
  const owner=createSceneSettingOverrides([{element:f.sun,value:false},{element:f.atmosphere,value:false},{element:f.ambient,value:'flat'}]);
  // A user can intentionally retain the temporary value by emitting a normal input.
  f.sun.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
  f.ambient.dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));owner.restore();
  assert.equal(f.sun.checked,false);assert.equal(f.atmosphere.checked,false);assert.equal(f.ambient.value,'flat');f.dom.window.close();
});
test('invalid patches reject atomically and old listeners cannot mutate a subsequent override',()=>{
  const f=fixture();
  for(const entries of [[],[{element:f.sun,value:'false'}],[{element:f.ambient,value:'missing'}],[{element:f.sun,value:false},{element:f.sun,value:true}]])assert.throws(()=>createSceneSettingOverrides(entries));
  assert.equal(f.sun.checked,true);assert.equal(f.ambient.value,'hemi');
  const a=createSceneSettingOverrides([{element:f.sun,value:false}]);a.restore();
  const b=createSceneSettingOverrides([{element:f.sun,value:false}]);f.sun.checked=true;f.sun.dispatchEvent(new f.dom.window.Event('change'));b.restore();assert.equal(f.sun.checked,true);f.dom.window.close();
});
test('actual scene lifetime restores overrides on exit rather than booting another renderer to reset settings',()=>{
  const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
  assert.match(app,/sceneSettingOverrides = window.EngineSceneSettingOverrides.create/);
  assert.ok(app.indexOf('sceneSettingOverrides?.restore()')>app.indexOf("listenScene(window, 'air:return-to-menu'"));
});
