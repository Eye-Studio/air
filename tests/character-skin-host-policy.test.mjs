import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start = app.indexOf('function shouldUseCharacterGpuSkinning(');
const end = app.indexOf('\nfunction createSceneScope()',start);
assert.ok(start > 0 && end > start);
const select = vm.runInNewContext(`${app.slice(start,end)};shouldUseCharacterGpuSkinning`,{URLSearchParams});

test('shared GPU pose remains exact loopback-only, explicit, character-demanded and default off',() => {
  const search = '?framePerf=1&characterGpuSkinning=1';
  for (const hostname of ['localhost','127.0.0.1','[::1]']) {
    assert.equal(select({hostname,search,hasCharacter:true}),true);
  }
  for (const hostname of ['airengine.tech','192.168.2.80','localhost.example','']) {
    assert.equal(select({hostname,search,hasCharacter:true}),false);
  }
  for (const value of ['', '?framePerf=1', '?characterGpuSkinning=1',
    search+'&framePerf=1', search+'&characterGpuSkinning=0',
    '?framePerf=0&characterGpuSkinning=1', '?framePerf=1&characterGpuSkinning=true']) {
    assert.equal(select({hostname:'localhost',search:value,hasCharacter:true}),false);
  }
  for (const hasCharacter of [false,undefined,null,1,'true']) {
    assert.equal(select({hostname:'localhost',search,hasCharacter}),false);
  }
});
