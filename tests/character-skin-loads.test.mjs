import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { skinVertices } from '../engine/character/skinning.mjs';
import { skinVertices as original } from '../tools/fixtures/character-skinning-6c125ce.mjs';

const identity = [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
test('scalar numerical oracle is frozen independently of Git history', () => {
  const source = readFileSync(new URL('../tools/fixtures/character-skinning-6c125ce.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
  assert.equal(createHash('sha256').update(source).digest('hex'),'8da7b264129970ef707cb922d275e76b15f5d649457346fa017460b35e841062');
});
test('each active influence reads 12 matrix coefficients instead of 21 with identical output', () => {
  const data = { vertexCount:1, bindPositions:new Float32Array([1,2,3]),
    bindNormals:new Float32Array([0.3,0.4,0.5]), skinIndices:new Uint16Array([0,0,0,0]),
    skinWeights:new Float32Array([1,0,0,0]) };
  function run(fn) {
    let reads = 0;
    const matrix = new Proxy(identity, { get(target,key) {
      if (/^\d+$/.test(String(key))) reads++;
      return target[key];
    } });
    const pos = new Float32Array(3), norm = new Float32Array(3);
    fn(data,matrix,identity,identity,pos,norm);
    return { reads, pos, norm };
  }
  const a = run(original), b = run(skinVertices);
  assert.equal(a.reads,21);
  assert.equal(b.reads,12);
  assert.deepEqual(a.pos,b.pos);
  assert.deepEqual(a.norm,b.norm);
});

test('mutable matrices, zero weights and threshold boundaries remain bit-identical', () => {
  const data = { vertexCount:2, bindPositions:new Float32Array([-0,2,-3,4,-5,6]),
    bindNormals:new Float32Array([0,0,0,1e-30,1e30,0]),
    skinIndices:new Uint16Array([0,1,0,1,1,0,1,0]),
    skinWeights:new Float32Array([0,0,0,0,0.9998,0.0001,0.00005,0]) };
  const bones = new Float32Array([...identity,...identity]);
  for (let pose=0;pose<12;pose++) {
    bones[16]=1+pose/10; bones[29]=pose-6; bones[18]=pose/20;
    const ap=new Float32Array(6), an=new Float32Array(6), bp=new Float32Array(6), bn=new Float32Array(6);
    original(data,bones,identity,identity,ap,an);
    skinVertices(data,bones,identity,identity,bp,bn);
    assert.deepEqual(new Uint32Array(ap.buffer),new Uint32Array(bp.buffer));
    assert.deepEqual(new Uint32Array(an.buffer),new Uint32Array(bn.buffer));
  }
});
