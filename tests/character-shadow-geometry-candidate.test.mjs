import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createCharacterShadowBvh as original } from '../tools/fixtures/character-shadow-bvh-eade65b7.mjs';
import { geometryOnlyShadowSource, compareShadowGeometry } from '../tools/candidates/character-shadow-geometry.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const source = await readFile(new URL('../tools/fixtures/character-shadow-bvh-eade65b7.mjs', import.meta.url), 'utf8');
const { createCharacterShadowBvh: candidate } = await import('data:text/javascript;base64,'
  + Buffer.from(geometryOnlyShadowSource(source)).toString('base64'));
const identity = () => Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);

test('isolated shadow-only packing preserves full geometry across changing poses and models', () => {
  for (const count of [1,2,17,257]) {
    const positions = Float32Array.from({length: (count + 2) * 3}, (_,i) => Math.sin(i * .37));
    const indices = Uint32Array.from({length: count * 3}, (_,i) => Math.floor(i / 3) + i % 3);
    const uvs = Float32Array.from({length: (count+2)*2}, (_,i) => i * .1);
    const a = original(positions, indices), b = candidate(positions, indices);
    for (let frame = 0; frame < 8; frame++) {
      positions[0] = frame === 0 ? -0 : frame * .1;
      const model = identity(); model[0] = frame === 3 ? -1 : 1; model[12] = frame * 31.25;
      a.refit(positions, uvs, model); b.refit(positions, null, model);
      assert.equal(compareShadowGeometry(a,b), a.nodeCount*8 + a.triCount*9);
      assert.ok(b.data.subarray(b.triangleOffset).every((v,i) => i%16 < 9 || v === 0));
    }
    b.data[b.triangleOffset] += 1;
    assert.throws(() => compareShadowGeometry(a,b), /differs/);
    b.refit(positions, null, identity()); a.refit(positions, uvs, identity());
    compareShadowGeometry(a,b);
  }
});

test('position/model rejection still occurs before published geometry writes', () => {
  const p=Float32Array.from([0,0,0,1,0,0,0,1,0]);
  const b=candidate(p,Uint32Array.from([0,1,2])); b.refit(p,null,identity());
  const before=b.data.slice(); const bad=p.slice(); bad[1]=NaN;
  assert.throws(()=>b.refit(bad,null,identity()),/non-finite/);
  assert.deepEqual(b.data,before);
  const model=identity(); model[0]=Infinity;
  assert.throws(()=>b.refit(p,null,model),/non-finite/);
  assert.deepEqual(b.data,before);
});

test('pinned transform refuses stale or already transformed source', () => {
  assert.throws(()=>geometryOnlyShadowSource(source+'\n'),/pinned/);
  assert.throws(()=>geometryOnlyShadowSource(geometryOnlyShadowSource(source)),/pinned/);
});

test('audited shadow-reader closure never reaches legacy UV material sampling', async () => {
  const {builder, source: wgsl} = await loadRayTransport('direct');
  const names = new Set([...wgsl.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m=>m[1]));
  const roots = ['characterShadowHitDistance','characterShadowBlocked','characterBvhLineVisibility'];
  const reachable = new Map();
  const pending = [...roots];
  while(pending.length) {
    const name = pending.pop(); if(reachable.has(name)) continue;
    const body = builder.functionRange(wgsl,name).text.replace(/\/\/[^\n]*/g,'');
    reachable.set(name,body);
    for(const call of body.matchAll(/\b(\w+)\s*\(/g)) {
      if(names.has(call[1]) && !reachable.has(call[1])) pending.push(call[1]);
    }
  }
  assert.ok(!reachable.has('charTriUv'));
  assert.ok(!reachable.has('traceCharacter'));
  const readers = [...reachable].filter(([,s])=>/characterTris\[/.test(s)).map(([n])=>n).sort();
  assert.deepEqual(readers, ['charCapsuleA','charCapsuleB','charCapsuleRadius',
    'characterBvhLineVisibilityFast','characterBvhQuery','characterEmitterBoundsInterval','characterEmitterBoundsOverlap',
    'characterNodeEmitterInterval'].sort());
  const reads = name => [...reachable.get(name).matchAll(/characterTris\[([^\]]+)\]/g)]
    .map(m=>m[1].replaceAll(/\s/g,'')).sort();
  const vertices = ['t',...Array.from({length:8},(_,i)=>`t+${i+1}`)];
  assert.deepEqual(reads('characterNodeEmitterInterval'),vertices.slice().sort());
  assert.deepEqual(reads('characterBvhQuery'),[...vertices,'b','b+1','b+2','b+3','b+4','b+5','b+6','b+7'].sort());
  for(const name of ['characterEmitterBoundsInterval','characterEmitterBoundsOverlap']) {
    assert.deepEqual(reads(name),['index','index+1','index+2','index+4','index+5','index+6'].sort());
  }
  assert.deepEqual(reads('characterBvhLineVisibilityFast'),['index+3','index+3','index+7']);
  assert.match(reachable.get('characterBvhLineVisibilityFast'),/let index = base - nodes \* 8 \+ node \* 8;/);
  assert.match(reachable.get('characterBvhQuery'),/let t = triBase \+ tri \* 16;/);
  assert.match(reachable.get('characterNodeEmitterInterval'),/let t = base \+ tri \* 16;/);
});
