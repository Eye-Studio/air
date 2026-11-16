import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {assertRigidRetirementRenderEquivalent,terrainPrimaryRenderSourceWithoutRetirement} from './helpers/rigid-retirement-render-equivalence.mjs';

test('retirement preserves immediate pre-change render source, not historical GPU qualification',()=>{
  const files=unzipSync(readFileSync(new URL('./fixtures/rigid-retirement-baseline.zip',import.meta.url)));
  const manifest=JSON.parse(Buffer.from(files['manifest.json']));
  assert.equal(manifest.commit,'ceef50282fa8230cdb1151a66e6d00ea9f4e69df');
  const hashes={
    'rhi/rigid-pro-pass.mjs':'e9d42394ac991209ff33d881a504b1bde5fa5bb0d38c1b5f45602072908e745f',
    'engine/render/terrain-primary-layer.mjs':'a8d82c57660ad1980fced4ce4f9e26dbc08326819e77daca5109cd137763af8e',
  };
  for(const [path,hash] of Object.entries(hashes)){
    assert.equal(manifest.hashes[path],hash);
    assert.equal(createHash('sha256').update(files[path]).digest('hex'),hash);
    const previous=Buffer.from(files[path]).toString().replaceAll('\r\n','\n');
    const current=readFileSync(new URL('../'+path,import.meta.url),'utf8');
    if(path.startsWith('rhi/'))assertRigidRetirementRenderEquivalent(previous,current);
    else assert.equal(terrainPrimaryRenderSourceWithoutRetirement(current),previous);
  }
});
