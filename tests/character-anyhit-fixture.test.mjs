import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, sep } from 'node:path';
import { buildCharacterAnyHitFixture } from '../tools/character-anyhit-fixture.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const positive=await buildCharacterAnyHitFixture(root);

test('any-hit fixture retains selected, pinned-original and independent CPU ports', () => {
  assert.equal(positive.expected.length,274);
  assert.equal(positive.baselineRevision,'dc33e7f7b464f90ce56b5712411eff563c9652dd');
  assert.match(positive.shader,/fn originalBvhHit/);
  assert.match(positive.shader,/fn characterBvhQuery/);
  assert.match(positive.shader,/let distance=characterBvhHit/);
  assert.equal(positive.expected[27][0],1);
  assert.equal(positive.expected[27][1],1);
  assert.equal(positive.input_stride,352);
  assert.equal(positive.record_stride,816);
  assert.equal(positive.inputs.length,274*88);
});

test('miss control changes only selected boolean, preserving original and CPU expectations', async () => {
  const negative=await buildCharacterAnyHitFixture(root,{missControl:true});
  assert.deepEqual(negative.inputs,positive.inputs);
  assert.deepEqual(negative.expected,positive.expected);
  assert.equal(negative.shader,positive.shader.replace(/let blocked=characterBvhQuery\([^\n]+\)>0\.0;/,'let blocked=false;'));
});

test('fixture exports identical GPU shader from a source archive without Git', async () => {
  const parent=resolve(tmpdir());
  const archive=await mkdtemp(join(parent,'air-anyhit-'));
  if(!archive.startsWith(parent+sep)) throw new Error('Temporary archive escaped its parent');
  try {
    for(const path of [
      'shaders/webgpu/ray-character.js',
      'shaders/webgpu/ray-glass-transport-builder.js',
      'engine/character/shadow-bvh.mjs',
      'tools/fixtures/character-bvh-original-dc33e7f.wgsl',
    ]) {
      await mkdir(dirname(join(archive,path)),{recursive:true});
      await copyFile(join(root,path),join(archive,path));
    }
    const exported=await buildCharacterAnyHitFixture(archive);
    assert.equal(exported.shaderSha256,positive.shaderSha256);
    assert.deepEqual(exported.expected,positive.expected);
  } finally {
    await rm(archive,{recursive:true,force:true});
  }
});
