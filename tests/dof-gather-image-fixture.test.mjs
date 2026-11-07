import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { buildDofGatherImageFixture } from '../tools/dof-gather-image-gpu.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const fixture = await buildDofGatherImageFixture();

test('image fixture uses exact three-mode gather functions and real input texture contracts', async () => {
  const { ray,builder,manifest } = await loadRayTransport('glass');
  const source = manifest.buildRayPassWGSL(ray,'outputDof',{ maxSpheres:32 });
  for(const name of ['thinLensCocRadius','proCocPixels','proDepthAt','proClampPixel','proGatherSample','proScreenDofColor','proScreenUv','hash','dofNoiseSeed']) {
    assert.equal(builder.functionRange(fixture.source,name).text,builder.functionRange(source,name).text,name);
  }
  assert.equal(fixture.width,128); assert.equal(fixture.height,80);
  assert.equal(fixture.floatCount,128*80*4*4);
  assert.equal(fixture.textures.length,2);
  assert.equal(fixture.textures[0].storage,true);
  assert.equal(fixture.textures[0].data.length,128*80*4);
  assert.equal(fixture.textures[1].data.length,128*80*4);
  assert.match(fixture.source,/u.flags1.w = f32\(mode\)/);
  assert.match(fixture.source,/if \(gid.x >= 40960u\)/);
});

test('image execution comparison checks every color/alpha, not beauty or a hidden reference', () => {
  const pixels = new Array(fixture.floatCount).fill(0);
  for(let i=3;i<pixels.length;i+=4) pixels[i]=1;
  assert.equal(fixture.compare(pixels),true,'Black is a legal image; this is not a quality oracle');
  assert.equal(fixture.compare([]),false);
  for(const bad of [-9876,Infinity,NaN,100]) {
    const changed=[...pixels]; changed[0]=bad; assert.equal(fixture.compare(changed),false);
  }
  const changed=[...pixels]; changed[3]=0; assert.equal(fixture.compare(changed),false);
  assert.notEqual(fixture.mutant,fixture.source);
});

test('retained image decodes the actual complete GPU readback, not a fabricated preview', () => {
  const base=new URL('../docs/evidence/dof-gather-image-20261107/',import.meta.url);
  const receipt=JSON.parse(readFileSync(new URL('receipt.json',base),'utf8'));
  assert.deepEqual(receipt.errors,[]);
  assert.equal(receipt.currentExecution,true); assert.equal(receipt.negativeExecution,false);
  for(const [name,hash] of Object.entries(receipt.hashes))
    assert.equal(createHash('sha256').update(readFileSync(new URL(name,base))).digest('hex'),hash);
  assert.equal(receipt.sourceSha256,receipt.hashes['current.wgsl']);
  const raw=readFileSync(new URL('current.bin',base));
  assert.equal(raw.length,128*80*4*16);
  const values=new Float32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
  const image=PNG.sync.read(readFileSync(new URL('gather-panels.png',base)));
  assert.equal(image.width,1536); assert.equal(image.height,240);
  for(let mode=0;mode<4;mode++) for(let y=0;y<80;y++) for(let x=0;x<128;x++) {
    const src=(mode*128*80+y*128+x)*4, dst=(y*3*1536+(mode*128+x)*3)*4;
    for(let c=0;c<3;c++) assert.equal(image.data[dst+c],Math.round(255*Math.pow(values[src+c]/(1+values[src+c]),1/2.2)));
    assert.equal(image.data[dst+3],255);
  }
});
