import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { skinVertices } from '../engine/character/skinning.mjs';
import { skinVertices as originalSkin } from '../tools/fixtures/character-skinning-6c125ce.mjs';

const window = {};
for (const path of ['engine/visibility.js', 'engine/character/math.js']) {
  vm.runInNewContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), { window });
}
const { measurePositionBounds, boundsVisible } = window.EngineVisibility;
const identity = () => new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const viewport = {width:1000,height:1000};
const point = (x,y,z) => ({min:[x,y,z],max:[x,y,z]});
const box = {min:[-.5,-.5,.25],max:[.5,.5,.75]};
const visible = bounds => boundsVisible(bounds,identity(),identity(),viewport);

test('bounds own exact fresh posed extrema, including subarray offsets and same-array mutation', () => {
  const source = new Float32Array([999, -2,4,8, 7,-9,1, 999]);
  const positions = source.subarray(1,7);
  const a = measurePositionBounds(positions);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), {min:[-2,-9,1],max:[7,4,8]});
  positions[0] = -20;
  const b = measurePositionBounds(positions);
  assert.equal(a.min[0], -2); assert.equal(b.min[0], -20);
  for (const bad of [null,[],[1,2],[1,2,NaN],[1,Infinity,2],['1',2,3],{length:2**32+3}]) {
    assert.equal(measurePositionBounds(bad), null);
  }
});

test('WebGPU homogeneous planes reject only wholly outside and retain boundary/straddling bounds', () => {
  assert.equal(visible(box), true);
  for (const p of [[-2,0,.5],[2,0,.5],[0,-2,.5],[0,2,.5],[0,0,-1],[0,0,2]]) {
    assert.equal(visible(point(...p)), false);
  }
  for (const p of [[-1,0,.5],[1,0,.5],[0,-1,.5],[0,1,.5],[0,0,0],[0,0,1]]) {
    assert.equal(visible(point(...p)), true);
  }
  assert.equal(visible({min:[-20,-20,-20],max:[20,20,20]}), true);
  assert.equal(visible({min:[-.1,-.1,-1],max:[.1,.1,.5]}), true);
  assert.equal(visible(point(1.003,0,.5)), true, '2px expanded border');
  assert.equal(visible(point(1.02,0,.5)), false);
});

test('negative w, camera crossing, reflected/sheared models and per-eye translation use actual matrices', () => {
  const projection = new Float32Array(16);
  window.EngineCharacterMath.mat4ViewProjRayMatch(projection,
    {x:1,y:0,z:0},{x:0,y:1,z:0},{x:0,y:0,z:1},70,1,1,.1,5000);
  assert.equal(boundsVisible(point(0,0,-2),identity(),projection,viewport), false);
  assert.equal(boundsVisible({min:[-.1,-.1,-1],max:[.1,.1,1]},identity(),projection,viewport), true);
  const model = identity(); model[0] = -2; model[4] = .5; model[12] = 2;
  assert.equal(boundsVisible(box,model,identity(),viewport), true);
  model[12] = 10;
  assert.equal(boundsVisible(box,model,identity(),viewport), false);
  model[12] = 1e12 - (1e12 + .25);
  assert.equal(boundsVisible(box,model,identity(),viewport), true);
});

test('malformed, inverted, nonfinite, projective and f32-overflow cases fail open without mutation', () => {
  for (const bad of [null,{}, {min:[2,0,0],max:[1,1,1]}, {min:[NaN,0,0],max:[1,1,1]}]) {
    assert.equal(visible(bad), true);
  }
  for (const value of [NaN,Infinity,1e300]) {
    const m = identity(); m[0] = value;
    assert.equal(boundsVisible(box,m,identity(),viewport), true);
  }
  const projective = identity(); projective[3] = .5;
  assert.equal(boundsVisible(box,projective,identity(),viewport), true);
  const huge = identity(); huge[0] = 1e30;
  assert.equal(boundsVisible(point(1e30,0,0),huge,identity(),viewport), true);
  for (const bad of [null,{}, {width:0,height:100}, {width:100,height:NaN}]) {
    assert.equal(boundsVisible(box,identity(),identity(),bad), true);
  }
  const before = structuredClone(box), m = identity(), v = identity();
  boundsVisible(box,m,v,viewport);
  assert.deepEqual(box,before); assert.deepEqual(m,identity()); assert.deepEqual(v,identity());
  assert.equal(typeof window.EngineVisibility.createVisibility, 'function', 'existing light visibility retained');
});

function f32Transform(m, p) {
  return Array.from({length:4}, (_, row) => {
    let sum = Math.fround(m[row] * p[0]);
    for (let col = 1; col < 4; col++) sum = Math.fround(sum + Math.fround(m[col*4+row]*p[col]));
    return sum;
  });
}

test('independent f32 shader witnesses never disappear under random affine transforms and coverage offsets', () => {
  let seed = 0x12345678, witnesses = 0, rejected = 0;
  const random = () => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/2**32; };
  for (let sample = 0; sample < 1200; sample++) {
    const positions = Float32Array.from({length:18}, () => (random()-.5)*4);
    const bounds = measurePositionBounds(positions), m = identity(), v = identity();
    for (const i of [0,1,2,4,5,6,8,9,10]) m[i] = (random()-.5)*3;
    m[12] = (random()-.5)*8; m[13] = (random()-.5)*8; m[14] = (random()-.5)*4;
    v[11] = sample%2 ? .3 : 0;
    const result = boundsVisible(bounds,m,v,viewport);
    if (!result) rejected++;
    // Original vertices and barycentric triangle points are independent witnesses.
    for (let i = 0; i < 9; i++) {
      const a = i%6*3, b = (i+1)%6*3;
      const p = [0,1,2].map(axis => Math.fround((positions[a+axis]+positions[b+axis])*.5));
      const c = f32Transform(v,f32Transform(m,[...p,1]));
      c[0] = Math.fround(c[0] + .001*c[3]); c[1] = Math.fround(c[1] - .001*c[3]);
      if (c[0]>=-c[3] && c[0]<=c[3] && c[1]>=-c[3] && c[1]<=c[3] && c[2]>=0 && c[2]<=c[3]) {
        witnesses++; assert.equal(result,true, `lost visible sample ${sample}`);
      }
    }
  }
  assert.ok(witnesses>100); assert.ok(rejected>100);
});

test('dot-product cancellation remains conservative relative to intermediates, not just final clip magnitude', () => {
  const model = identity(); model[0] = 1e8; model[12] = -1e8;
  const projection = identity(); projection[0] = 1e-3;
  const bounds = point(1.00001,0,.5);
  const c = f32Transform(projection,f32Transform(model,[...bounds.min,1]));
  assert.ok(c[0] <= c[3]);
  assert.equal(boundsVisible(bounds,model,projection,viewport), true);
});

test('fused pose bounds match stored f32 extrema and preserve frozen skinning output bit-for-bit', () => {
  const data = {vertexCount:2, bindPositions:new Float32Array([1.00001,-2,3,-4,5,-6]),
    bindNormals:new Float32Array([.2,.3,.4,0,1,0]), skinIndices:new Uint16Array(8),
    skinWeights:new Float32Array([1,0,0,0,1,0,0,0])};
  const bones = identity();
  for (let frame = 0; frame < 20; frame++) {
    bones[12] = frame*.1; bones[0] = 1+frame*.03;
    const p = new Float32Array(6), n = new Float32Array(6), op = new Float32Array(6), on = new Float32Array(6);
    originalSkin(data,bones,identity(),identity(),op,on);
    const bounds = skinVertices(data,bones,identity(),identity(),p,n,undefined,true);
    assert.deepEqual(new Uint32Array(p.buffer),new Uint32Array(op.buffer));
    assert.deepEqual(new Uint32Array(n.buffer),new Uint32Array(on.buffer));
    assert.deepEqual(JSON.parse(JSON.stringify(bounds)),JSON.parse(JSON.stringify(measurePositionBounds(p))));
  }
  const aliased = new Float32Array(6);
  assert.equal(skinVertices(data,bones,identity(),identity(),aliased,aliased,undefined,true), null);
  data.bindPositions[0] = NaN;
  assert.equal(skinVertices(data,bones,identity(),identity(),new Float32Array(6),new Float32Array(6),undefined,true), null);
});
