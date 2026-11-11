import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {rocketUiLightingProfile} from '../tools/helpers/rocket-ui-lighting-profile.mjs';

test('lighting diagnostic reads real HTML through its real registry without replacing mission FOV',async()=>{
  const root=fileURLToPath(new URL('../',import.meta.url));
  const profile=await rocketUiLightingProfile(root);
  assert.deepEqual(profile.settings,{enableShadows:1,shadowMethod:3,enableSmartReflections:1,autoExposure:true});
  assert.ok(!('fov' in profile.settings));
  assert.match(profile.scope,/not live browser/);
  for(const source of profile.sources){
    const bytes=await readFile(new URL('../'+source.path,import.meta.url));
    assert.equal(source.sha256,createHash('sha256').update(bytes).digest('hex'));
  }
});
