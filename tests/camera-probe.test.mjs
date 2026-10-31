import test from 'node:test';
import assert from 'node:assert/strict';
import {attachCameraProbe} from '../env/browser/camera-probe.mjs';
test('camera diagnostics capture only on explicit request and abort retires panel and callbacks',()=>{
 const abort=new AbortController(),created=[],attached=[];
 const doc={body:{append:node=>attached.push(node)},createElement(tag){const node=Object.assign(new EventTarget(),
  {tag,style:{},children:[],append(...children){this.children.push(...children);},remove(){attached.splice(attached.indexOf(this),1);}});created.push(node);return node;}};
 const probe=attachCameraProbe({signal:abort.signal,document:doc});let calls=0;
 probe.setSource(()=>{calls++;return {camera:{x:6371342.123456,y:-.004,z:2},fov:55};});
 probe.setResolution({safeT:.02});assert.equal(calls,0);
 const button=created.find(x=>x.tag==='button'),output=created.find(x=>x.tag==='pre');
 button.dispatchEvent(new Event('click'));assert.equal(calls,1);
 const result=JSON.parse(output.textContent);assert.equal(result.state.camera.x,6371342.123456);assert.equal(result.resolution.safeT,.02);
 abort.abort();button.dispatchEvent(new Event('click'));assert.equal(calls,1);assert.equal(attached.length,0);
 probe.setSource(()=>assert.fail('Retired source called'));probe.setResolution({safeT:100});
});
