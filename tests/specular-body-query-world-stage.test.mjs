import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import {stageSpecularBodyQueryWorld} from '../tools/stage-specular-body-query-world.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('isolated world QA stages exact shared sources, original layout and six-stage schedule',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'air-body-query-stage-'));
  try {
    const receipt=await stageSpecularBodyQueryWorld(directory);
    assert.equal(receipt.productionBundlesChanged,false);
    const manifest=JSON.parse(await readFile(join(directory,'manifest.json')));
    assert.equal(manifest.manifest.bytesPerPixel,384);
    assert.equal(manifest.originalStages.length,5);
    assert.equal(manifest.candidateStages.length,6);
    assert.equal(manifest.candidateStages[1].id,'specularBodyQuery');
    assert.equal(sha(await readFile(join(directory,'manifest.json'))),receipt.manifestSHA256);
    for(const [source,destination]of [
      ['rhi/webgpu-glass-transport.js','webgpu-glass-transport.js'],
      ['rhi/webgpu-frame-targets.js','webgpu-frame-targets.js'],
      ['shaders/webgpu/specular-body-query-split.mjs','helpers/specular-body-query-split.mjs']]) {
      assert.equal(sha(await readFile(join(directory,destination))),receipt.inputs[source].sha256);
    }
    const html=await readFile(join(directory,'index.html'),'utf8');
    assert.match(html,/Loopback only/);
    assert.match(html,/fetch\('\/ground\/index.html'\)/);
    assert.match(html,/await runner\?\.dispose\(\);\}finally\{await owner.dispose/);
    await assert.rejects(stageSpecularBodyQueryWorld(directory),/must be empty/);
    assert.equal(sha(await readFile(join(directory,'manifest.json'))),receipt.manifestSHA256);
  } finally {
    const child=relative(resolve(tmpdir()),resolve(directory));
    assert.ok(child.startsWith('air-body-query-stage-')&&!isAbsolute(child)&&!child.startsWith('..'));
    await rm(directory,{recursive:true,force:true});
  }
});

test('staging never accepts an implicit or relative output directory',async()=>{
  for(const target of [undefined,'','dist/tests/unsafe'])await assert.rejects(stageSpecularBodyQueryWorld(target),/Explicit absolute/);
});
