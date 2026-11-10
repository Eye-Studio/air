import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {restorePreGlassCandidates} from './helpers/glass-candidate-source-revision.mjs';

test('historical optional-variant inverses authenticate whole files and reject unrelated source changes',async()=>{
  for(const path of ['tools/helpers/aperture-glass-fixture.mjs','shaders/webgpu/aperture-lens-glass.mjs']){
    const source=await readFile(new URL('../'+path,import.meta.url),'utf8');
    const restored=restorePreGlassCandidates(path,source);
    assert.equal(restorePreGlassCandidates(path,restored),restored);
    assert.throws(()=>restorePreGlassCandidates(path,source+'\n// unrelated drift'));
  }
});
