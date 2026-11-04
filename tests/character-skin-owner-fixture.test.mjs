import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {stageCharacterSkinOwnerQa} from '../tools/stage-character-skin-owner-qa.mjs';

test('GPU admission fixture bundles real owners and stages exclusively inside the chosen existing host',async()=> {
  const temp=await realpath(await mkdtemp(path.join(tmpdir(),'air-skin-owner-')));
  const host=path.join(temp,'dist'),dest=path.join(host,'tests','character-skin-owner-qa-test');
  try {
    await mkdir(host);
    const receipt=await stageCharacterSkinOwnerQa(dest,{hostDist:host});
    const bundle=await readFile(path.join(dest,'character-skin-owner-gpu.mjs'));
    assert.equal(createHash('sha256').update(bundle).digest('hex'),receipt.bundleSha256);
    for(const input of ['rhi/character-skin-pose.mjs','rhi/water-frame-admission-pass.mjs',
      'shaders/webgpu/character-skin.mjs','engine/render/frame-buffer-admission-source.mjs']) {
      assert.ok(receipt.inputs.includes(input),input);
    }
    assert.equal(receipt.runtime,'NOT RUN');
    const html=await readFile(path.join(dest,'index.html'),'utf8');
    assert.match(html,/Run GPU Fixture Once/);
    assert.match(bundle.toString(),/candidatePoisoned/);
    await assert.rejects(stageCharacterSkinOwnerQa(dest,{hostDist:host}),{code:'EEXIST'});
    assert.deepEqual(await readFile(path.join(dest,'character-skin-owner-gpu.mjs')),bundle);
    await assert.rejects(stageCharacterSkinOwnerQa(path.join(temp,'character-skin-owner-qa-outside'),{hostDist:host}),/NEW absolute/);
    await assert.rejects(stageCharacterSkinOwnerQa(dest,{hostDist:'relative'}),/Absolute existing/);
  } finally {
    assert.equal(path.dirname(temp),await realpath(tmpdir()));
    assert.ok(path.basename(temp).startsWith('air-skin-owner-'));
    await rm(temp,{recursive:true,force:true});
  }
});
