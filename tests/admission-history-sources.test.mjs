import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { WATER_FRAME_ADMISSION_WGSL } from '../engine/water/frame-admission.mjs';
import { admissionHistoryControls, POST_CONTROL_SHA256, COMPOSE_CONTROL_SHA256 } from './admission-history-sources.mjs';
import {restorePreSharpenPost} from './helpers/sharpen-source-revision.mjs';

const context={window:{}};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/post.js',import.meta.url),'utf8'),context);
const currentPost=context.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float');
const post=restorePreSharpenPost(currentPost);
const controls=admissionHistoryControls(post,WATER_FRAME_ADMISSION_WGSL.compose);
const hash=text=>createHash('sha256').update(text).digest('hex');

test('historical post controls retain the exact reviewed pre-sharpen source without repinning',()=>{
  assert.notEqual(currentPost,post);assert.equal(restorePreSharpenPost(post),post);
  assert.throws(()=>restorePreSharpenPost(currentPost+'\n// unrelated drift\n'),/Unreviewed/);
});

test('negative controls recover exact independently pinned pre-fix production sources',()=>{
  assert.equal(hash(controls.post),POST_CONTROL_SHA256);
  assert.equal(hash(controls.compose),COMPOSE_CONTROL_SHA256);
  assert.notEqual(post,controls.post);
  assert.notEqual(WATER_FRAME_ADMISSION_WGSL.compose,controls.compose);
});
test('only the generated-image shift condition changes in the shared post source',()=>{
  assert.equal(post.replace('if (post.fgMode > 1.5 && post.resetAccum < 0.5) {',
    'if (post.fgMode > 1.5) {'),controls.post);
  assert.match(post,/post\.fgMode > 1\.5 && post\.resetAccum < 0\.5/);
});
test('recovery controls fail closed on missing, duplicate or already reversed shapes',()=>{
  for(const bad of [controls.post,post+post,post.replace('post.fgMode > 1.5','post.fgMode > 1.6')]) {
    assert.throws(()=>admissionHistoryControls(bad,WATER_FRAME_ADMISSION_WGSL.compose),/drift/);
  }
  assert.throws(()=>admissionHistoryControls(post,controls.compose),/drift/);
  assert.throws(()=>admissionHistoryControls(post,WATER_FRAME_ADMISSION_WGSL.compose.repeat(2)),/drift/);
});
