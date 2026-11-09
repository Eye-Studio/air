import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('real compiler detail updates the active boot label without inventing completed phases',async()=>{
 const elements=Object.fromEntries(['bootLoaderPie','bootLoaderText','bootLoaderStage','bootLoaderProcess'].map(id=>[id,
  {style:{setProperty(){}},dataset:{},setAttribute(){},textContent:'',offsetHeight:1}]));
 let now=1,release;const work=new Promise(resolve=>{release=resolve;});
 const context={window:{},document:{getElementById:id=>elements[id]},performance:{now:()=>now},
  setInterval:()=>1,clearInterval(){},setTimeout};vm.runInNewContext(readFileSync(new URL('../env/browser/boot-progress.js',import.meta.url),'utf8'),context);
 const report=context.window.EngineBootProgress.createBootReporter(async()=>{});report.setPlan(24);
 const pending=report('core passes',()=>work);await Promise.resolve();await Promise.resolve();
 assert.equal(report.getStep(),1);const percent=elements.bootLoaderText.textContent;
 now=1000;report.setDetail('Pro Render · directLighting · shader/pipeline');
 assert.equal(report.getStep(),1);assert.equal(elements.bootLoaderText.textContent,percent);
 assert.match(elements.bootLoaderProcess.textContent,/directLighting/);assert.match(elements.bootLoaderProcess.textContent,/0.0s/);
 report.setDetail('');assert.match(elements.bootLoaderProcess.textContent,/directLighting/);
 release();await pending;
});
