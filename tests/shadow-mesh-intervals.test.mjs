import test from 'node:test';
import assert from 'node:assert/strict';
import {buildShadowMeshIntervals as build} from '../tools/helpers/shadow-mesh-intervals.mjs';
const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const mesh=(p)=>({positions:Float32Array.from(p),indices:new Uint32Array([0,1,2])});
const full=()=>mesh([-4,-4,.5,4,-4,.5,0,4,.5]);
test('strict full-cell witnesses block behind, light ahead, and refuse touching depth',()=>{
  const owner=build({mesh:full(),matrix:identity(),resolution:4});
  assert.deepEqual(owner.query([.2,.2,.25]),{known:true,visibility:1});
  assert.deepEqual(owner.query([.2,.2,.75]),{known:true,visibility:0});
  assert.equal(owner.query([.2,.2,.5]).known,false);
  assert.ok(owner.metadata.fullCoverCells>0);
  assert.equal(owner.metadata.sourceCoverageCertified,false);
});
test('thin triangles constrain lower but never manufacture full-texel occlusion',()=>{
  const owner=build({mesh:mesh([-.8,-.8,.4,.8,.8,.4,.80001,.8,.4]),matrix:identity(),resolution:4});
  assert.deepEqual(owner.query([.2,.2,.2]),{known:true,visibility:1});
  assert.equal(owner.query([.2,.2,.8]).known,false);
  assert.equal(owner.metadata.fullCoverCells,0);
  const sparse=build({mesh:mesh([-.95,.95,.5,-.9,.95,.5,-.95,.9,.5]),matrix:identity(),resolution:4});
  assert.deepEqual(sparse.query([.7,-.7,.8]),{known:true,visibility:1});
});
test('sloped-plane cell bounds classify depths that global triangle extrema cannot',()=>{
  // Binary-exact F32 plane z=.5+.125*x+.0625*y: whole-triangle
  // range [-.25,.75], selected texel range [.5,.59375].
  const owner=build({mesh:mesh([-4,-4,-.25,4,-4,.75,0,4,.75]),matrix:identity(),resolution:4});
  assert.deepEqual(owner.query([.2,.2,.45]),{known:true,visibility:1});
  assert.deepEqual(owner.query([.2,.2,.65]),{known:true,visibility:0});
  assert.equal(owner.query([.2,.2,.53]).known,false);
  const s=owner.snapshot(),i=1*4+2;
  assert.ok(s.lower[i]>.49&&s.lower[i]<=.5);
  assert.ok(s.upper[i]>=.59375&&s.upper[i]<.60);
  // Independent analytic plane values at many points within this texel.
  for(let j=1;j<10;j++)for(let k=1;k<10;k++) {
    const x=k/20,y=j/20,z=.5+.125*x+.0625*y;
    assert.ok(z>=s.lower[i]&&z<=s.upper[i]);
  }
});
test('degenerate projections lower-contribute, map/cell boundaries remain unknown',()=>{
  const owner=build({mesh:mesh([-.8,-.8,.2,.8,.8,.4,0,0,.6]),matrix:identity(),resolution:4});
  assert.equal(owner.metadata.fullCoverCells,0);
  assert.equal(owner.query([.2,.2,.9]).known,false);
  for(const p of [[0,0,.8],[1,.2,.8],[1.1,.2,.8],[.2,.2,0],[.2,.2,1]])assert.equal(owner.query(p).known,false);
});
test('owned arrays/snapshots resist mutation and affine query projection matches translated coordinates',()=>{
  const geometry=full(),matrix=identity();matrix[12]=.25;
  const owner=build({mesh:geometry,matrix,resolution:4});
  const expected=owner.query([.1,.2,.8]),snapshot=owner.snapshot();
  geometry.positions.fill(999);geometry.indices.fill(0);matrix.fill(0);
  snapshot.lower.fill(-999);snapshot.upper.fill(-999);snapshot.empty.fill(1);
  assert.deepEqual(owner.query([.1,.2,.8]),expected);assert.equal(expected.visibility,0);
  assert.notEqual(owner.snapshot().lower[0],-999);
  assert.throws(()=>owner.query([,0,.5]));
});
test('malformed/perspective/singular inputs and excessive raster work reject',()=>{
  for(const matrix of [new Float32Array(16),new Float32Array(15)])assert.throws(()=>build({mesh:full(),matrix}));
  const perspective=identity();perspective[3]=1;assert.throws(()=>build({mesh:full(),matrix:perspective}));
  for(const resolution of [0,129,2.5])assert.throws(()=>build({mesh:full(),matrix:identity(),resolution}));
  const bad=full();bad.positions[0]=NaN;assert.throws(()=>build({mesh:bad,matrix:identity()}));
  const index=full();index.indices[0]=3;assert.throws(()=>build({mesh:index,matrix:identity()}));
  assert.throws(()=>build({mesh:full(),matrix:new Float32Array(new SharedArrayBuffer(64))}));
  const many=full();many.indices=new Uint32Array(123*3);
  for(let i=0;i<many.indices.length;i++)many.indices[i]=i%3;
  assert.throws(()=>build({mesh:many,matrix:identity(),resolution:128}),/work budget/);
});
