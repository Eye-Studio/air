import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, sep } from 'node:path';
import { buildCharacterAnyHitFixture, validateCharacterAnyHitTraversal } from '../tools/character-anyhit-fixture.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const positive=await buildCharacterAnyHitFixture(root);

test('any-hit fixture retains selected, pinned-original and independent CPU ports', () => {
  assert.equal(positive.expected.length,378);
  assert.equal(positive.baselineRevision,'dc33e7f7b464f90ce56b5712411eff563c9652dd');
  assert.match(positive.shader,/fn originalBvhHit/);
  assert.match(positive.shader,/fn characterBvhQuery/);
  assert.match(positive.shader,/let distance=characterBvhHit/);
  assert.equal(positive.expected[27][0],1);
  assert.equal(positive.expected[27][1],1);
  assert.equal(positive.input_stride,352);
  assert.equal(positive.record_stride,816);
  assert.equal(positive.inputs.length,378*88);
});

test('adversarial inputs retain signed zero, threshold neighbors, oblique rays and finite intervals', () => {
  const serialized=JSON.parse(JSON.stringify(positive));
  const index=name=>positive.names.indexOf(name);
  const result=name=>{const i=index(name); assert.ok(i>=0,name); return positive.expected[i];};
  assert.deepEqual(result('oblique-forward/max-8'),[1,1,1,1]);
  assert.deepEqual(result('oblique-reverse/max-8'),[1,3,1,1]);
  assert.deepEqual(result('negative-z/max-8'),[1,1,1,1]);
  for (const max of [-10,-.001,0,.0005,.001,.5,1]) {
    assert.deepEqual(result(`oblique-forward/max-${max}`),[0,-1,0,1]);
  }
  assert.equal(result('oblique-forward/max-1.0001')[0],1);
  assert.equal(result('oblique-miss/max-8')[0],0);
  const signed=index('parallel-0--0/inside');
  assert.ok(signed>=0);
  assert.equal(serialized.inputs[signed*88+7]&1,1);
  assert.match(positive.shader,/negativeZero=bitcast<f32>\(0x80000000u\)/);
  assert.equal((positive.shader.match(/c\.rd=vec4f\(fixtureDirection\(c\),c\.rd\.w\)/g)||[]).length,2);
  const directions=new Set(positive.names.flatMap((name,i)=>name.startsWith('parallel-0-')?[positive.inputs[i*88+4]]:[]));
  assert.equal(directions.size,7); // Zero plus three adjacent f32 magnitudes of each sign.
  assert.ok([...directions].some(x=>x>0&&x<1e-20));
  assert.ok([...directions].some(x=>x>1e-20));
  assert.ok(positive.names.some(name=>name.endsWith('/root-lo')));
  assert.ok(positive.names.some(name=>name.endsWith('/root-hi')));
});

test('exact slab normalization preserves scalar oracle and rejects unrelated drift', () => {
  const extract=name=>positive.shader.match(new RegExp(`fn ${name}\\([\\s\\S]*?\\n}`))[0];
  const query=extract('characterBvhQuery'), nearest=extract('characterBvhHit');
  const original=extract('originalBvhHit').replace('fn originalBvhHit(', 'fn characterBvhHit(');
  validateCharacterAnyHitTraversal(query,nearest,original);
  const scalar=original.slice(original.indexOf('    var near'),original.indexOf('    if (!overlap'));
  const scalarQuery=query.replace(/    let lo = vec3f[\s\S]*?(?=    if \(!overlap)/,scalar);
  assert.notEqual(scalarQuery,query);
  validateCharacterAnyHitTraversal(scalarQuery,nearest,original);
  for (const [from,to] of [
    ['select(rd, vec3f(1.0), parallel)','select(vec3f(1.0), rd, parallel)'],
    ['(lo - ro) / denominator','(lo - ro) * (vec3f(1.0) / denominator)'],
    ['abs(rd) < vec3f(1e-20)','abs(rd) <= vec3f(1e-20)'],
    ['ro < lo','ro <= lo'], ['ro > hi','ro >= hi'],
    ['max(lower.x, max(lower.y, lower.z))','max(max(lower.x, lower.y), lower.z)'],
    ['min(upper.x, min(upper.y, upper.z))','min(min(upper.x, upper.y), upper.z)'],
    ['vec3f(best), parallel','vec3f(maxDist), parallel'],
    ['near > far','near >= far'], ['hit.x < best','hit.x <= best'],
    ['characterTris[b + 3]','characterTris[b + 4]'],
    ['tri * 16','tri * 15'], ['intersectTriangle(ro, rd, a, c, d)','intersectTriangle(ro, rd, a, d, c)'],
    ['node = node + 1','node = node + 2'], ['return hit.x','return -1.0'],
  ]) {
    assert.ok(query.includes(from),from);
    assert.throws(()=>validateCharacterAnyHitTraversal(query.replace(from,to),nearest,original),/changed/,from);
  }
  assert.throws(()=>validateCharacterAnyHitTraversal(query,nearest.replace('false','true'),original),/Nearest wrapper changed/);
  assert.match(original,/for \(var axis = 0; axis < 3;/);
  assert.doesNotMatch(original,/let parallel/);
});

test('miss control changes only selected boolean, preserving original and CPU expectations', async () => {
  const negative=await buildCharacterAnyHitFixture(root,{missControl:true});
  assert.deepEqual(negative.inputs,positive.inputs);
  assert.deepEqual(negative.expected,positive.expected);
  assert.ok(positive.expected.some(row=>row[0]===1),'missing-shadow control must disagree with actual blockers');
  assert.ok(positive.expected.some(row=>row[0]===0),'also retain unblocked rays');
  assert.equal(negative.shader,positive.shader.replace(/let blocked=characterBvhQuery\([^\n]+\)>0\.0;/,'let blocked=false;'));
});

test('nearest omission control preserves boolean, original and CPU expectations', async () => {
  const negative=await buildCharacterAnyHitFixture(root,{nearestControl:true});
  assert.deepEqual(negative.inputs,positive.inputs);
  assert.deepEqual(negative.expected,positive.expected);
  assert.equal(negative.shader,positive.shader.replace(/let distance=characterBvhHit\([^\n]+\);/,'let distance=-1.0;'));
  assert.ok(positive.expected.some(row=>row[1]>0));
});

test('fixture exports identical GPU shader from a source archive without Git', async () => {
  const parent=resolve(tmpdir());
  const archive=await mkdtemp(join(parent,'air-anyhit-'));
  if(!archive.startsWith(parent+sep)) throw new Error('Temporary archive escaped its parent');
  try {
    for(const path of [
      'shaders/webgpu/ray-character.js',
      'shaders/webgpu/wgsl-module-selector.js',
      'shaders/webgpu/ray-glass-transport-builder.js',
      'engine/character/shadow-bvh.mjs',
      'engine/geometry/triangle-bvh.mjs',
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
