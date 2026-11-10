import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {restoreHistoricalOpticsSafety as restore} from './helpers/optics-safety-source-revision.mjs';

test('historical optics inverses recover pinned whole files without accepting unrelated edits',()=>{
  for(const [file,pin]of [
    ['ray-finish-entry.js','fde542edc5b6a7ec9e228ede36d74d0f4b8e2b11786b1eb38750f9484c62fe1d'],
    ['post.js','5b6a861a234ee84e88040c973515cb2dddd7df7771174e545b6ef4fa0cd946e6'],
    ['blit.js','95107ec8dd8e3d8292c4647827b300bbaf896b6166f87e952562821cd6696117'],
  ]){
    const source=readFileSync(new URL('../shaders/webgpu/'+file,import.meta.url),'utf8'),before=restore(source);
    assert.equal(createHash('sha256').update(before).digest('hex'),pin);assert.equal(restore(before),before);
    assert.throws(()=>restore(source+'\n// unrelated edit\n'),/Unreviewed/);
  }
});
