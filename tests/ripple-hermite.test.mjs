import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleRippleHermiteCell as sample, ripplePatchTaper as taper,
  taperRippleSample, rippleHermiteSpectralBounds as bounds,
  rippleHermiteWgslSource } from '../engine/water/ripple-hermite.mjs';
import { createRippleSpectrum } from '../engine/water/ripple-spectrum.mjs';

const near = (a, b, tol = 2e-10) => assert.ok(Math.abs(a-b) <= tol*Math.max(1, Math.abs(b)), `${a} != ${b}`);
const corners = [[0,0], [1,0], [0,1], [1,1]];
function polynomial(terms, x, z, ox = 0, oz = 0) {
  return terms.reduce((sum, [a,i,j]) => {
    if (i < ox || j < oz) return sum;
    for (let k = 0; k < ox; k++) a *= i-k;
    for (let k = 0; k < oz; k++) a *= j-k;
    return sum + a*x**(i-ox)*z**(j-oz);
  }, 0);
}
function polynomialJets(terms, sx, sz, offset = [0,0]) {
  return corners.map(([u,v]) => [[0,0],[1,0],[0,1],[1,1]].map(([ox,oz]) =>
    polynomial(terms, offset[0]+sx*u, offset[1]+sz*v, ox, oz)));
}

test('constant, affine, bilinear and full tensor cubic reproduce exact analytic derivatives', () => {
  const cases = [[[4,0,0]], [[2,0,0],[3,1,0],[-4,0,1]],
    [[2,0,0],[3,1,0],[-4,0,1],[7,1,1]],
    [[1,0,0],[2,3,0],[-3,0,3],[0.7,3,3],[-2,2,1],[5,1,2]]];
  for (const terms of cases) for (const spacing of [[0.25,0.25],[2.7,0.6]]) {
    const [sx,sz] = spacing, offset = [-0.13,0.24];
    const jets = polynomialJets(terms, sx, sz, offset);
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
      const u = i/12, v = j/12, r = sample(jets, spacing, [u,v]);
      const x = offset[0]+sx*u, z = offset[1]+sz*v;
      near(r.height, polynomial(terms,x,z));
      near(r.dx, polynomial(terms,x,z,1,0)); near(r.dz, polynomial(terms,x,z,0,1));
      for (const [k,[ox,oz]] of [[2,0],[1,1],[0,2]].entries()) {
        near(r.hessian[k], polynomial(terms,x,z,ox,oz));
      }
    }
  }
  const jets = polynomialJets(cases[2], 0.5, 0.5);
  assert.deepEqual(sample(jets, 0.5, [0.3,0.7]), sample(jets, [0.5,0.5], [0.3,0.7]));
});

test('arbitrary shared corner jets give C1 seams along both axes', () => {
  const nodes = Array.from({length: 9}, (_,i) => [Math.sin(i), Math.cos(2*i), i/9-0.5, Math.sin(3*i)]);
  const cell = (x,z) => [nodes[x+3*z],nodes[x+1+3*z],nodes[x+3*(z+1)],nodes[x+1+3*(z+1)]];
  for (let i = 0; i <= 100; i++) {
    const t = i/100;
    const a = sample(cell(0,0), [0.7,0.9], [1,t]), b = sample(cell(1,0), [1.3,0.9], [0,t]);
    const c = sample(cell(0,0), [0.7,0.9], [t,1]), d = sample(cell(0,1), [0.7,1.1], [t,0]);
    for (const key of ['height','dx','dz']) { near(a[key], b[key]); near(c[key], d[key]); }
  }
});

test('height, slopes and Hessian finite differences use the same arbitrary polynomial', () => {
  const jets = [[0.3,-1,2,-3],[0.6,2,-4,1],[-0.1,3,1,-2],[0.9,-2,3,5]];
  const spacing = [0.27,0.63], uv = [0.41,0.57], e = 1e-6;
  const r = sample(jets, spacing, uv);
  for (let axis = 0; axis < 2; axis++) {
    const p = [...uv], m = [...uv]; p[axis] += e/spacing[axis]; m[axis] -= e/spacing[axis];
    const a = sample(jets,spacing,p), b = sample(jets,spacing,m);
    near((a.height-b.height)/(2*e), axis ? r.dz : r.dx, 1e-7);
    near((a.dx-b.dx)/(2*e), r.hessian[axis], 1e-7);
    near((a.dz-b.dz)/(2*e), r.hessian[axis+1], 1e-7);
  }
});

test('separable taper is zero on/outside all edges and differentiates its product coherently', () => {
  for (const p of [[0,2],[4,2],[2,0],[2,4],[-1,2],[5,2],[2,-1],[2,5],[0,0]]) {
    assert.deepEqual(taper(p,[4,4],1), {weight:0,dx:0,dz:0});
    assert.deepEqual(taperRippleSample({height:2,dx:3,dz:4},taper(p,[4,4],1)), {height:0,dx:0,dz:0});
  }
  assert.deepEqual(taper([2,2],[4,4],1), {weight:1,dx:0,dz:0});
  for (const width of [0.4,1,3,7]) for (const p of [[0.2,0.3],[3.8,3.7],[2,2],[1,2],[2,1]]) {
    const r = taper(p,[4,4],width), e = 1e-5;
    assert.ok(r.weight >= 0 && r.weight <= 1);
    for (let axis = 0; axis < 2; axis++) {
      const plus = [...p], minus = [...p]; plus[axis] += e; minus[axis] -= e;
      near((taper(plus,[4,4],width).weight-taper(minus,[4,4],width).weight)/(2*e), axis ? r.dz : r.dx, 1e-7);
      const field = q => taperRippleSample({height:2+3*q[0]-4*q[1],dx:3,dz:-4},taper(q,[4,4],width));
      const f = field(p);
      near((field(plus).height-field(minus).height)/(2*e),axis ? f.dz : f.dx,1e-7);
    }
  }
});

test('taper C2 joins at outside edge and fade-width join, including overlapping center', () => {
  for (const width of [0.5,3]) {
    for (const edge of [0,width,4-width,4,2]) {
      const e = 1e-5, center = taper([edge,2],[4,4],width);
      const l = taper([edge-e,2],[4,4],width), r = taper([edge+e,2],[4,4],width);
      near(l.weight,r.weight,4e-5); near(l.dx,r.dx,4e-5);
      near((center.dx-l.dx)/e,(r.dx-center.dx)/e,0.003);
    }
  }
});

function spectralJets(bands, spacing, phases) {
  return corners.map(([x,z]) => {
    const jet = [0,0,0,0];
    bands.forEach((b,i) => {
      const phase = b.qx*x*spacing+b.qz*z*spacing+phases[i];
      const h = b.amplitude*Math.sin(phase), d = b.amplitude*Math.cos(phase);
      jet[0] += h; jet[1] += d*b.qx; jet[2] += d*b.qz; jet[3] -= h*b.qx*b.qz;
    });
    return jet;
  });
}

function insideBounds(r,b) {
  for (const key of ['height','dx','dz']) assert.ok(Math.abs(r[key]) <= b[key === 'height' ? 'heightM' : key] + 1e-12, key);
  r.hessian.forEach((v,i) => assert.ok(Math.abs(v) <= b[['xx','xz','zz'][i]] + 1e-10, `hessian ${i}`));
  assert.ok(Math.hypot(r.dx,r.dz) <= b.slope + 1e-12);
  const [xx,xz,zz] = r.hessian, center = (xx+zz)/2, radius = Math.hypot((xx-zz)/2,xz);
  assert.ok(Math.max(Math.abs(center+radius),Math.abs(center-radius)) <= b.curvaturePerM + 1e-10);
}

test('Bernstein phase-pair bounds contain dense phases/cells for resolved and undersampled spectra', () => {
  const sets = [[{qx:0,qz:0,amplitude:0.004}], [{qx:3,qz:-7,amplitude:0.001}],
    [{qx:83,qz:111,amplitude:0.002}], [{qx:-71,qz:0,amplitude:-0.003}],
    [{qx:12,qz:-32,amplitude:0.004},{qx:-51,qz:38,amplitude:0.001},{qx:0,qz:74,amplitude:0.002}]];
  for (const bands of sets) for (const spacing of [0.007,0.03,0.2]) {
    const b = bounds(bands,spacing);
    for (let phase = 0; phase < 36; phase++) for (let cell = 0; cell < 3; cell++) {
      const phases = bands.map((band,i) => phase*2*Math.PI/36*(i+1) + (band.qx*cell-band.qz*(cell+1))*spacing);
      const jets = spectralJets(bands,spacing,phases);
      for (let x = 0; x <= 12; x++) for (let z = 0; z <= 12; z++) insideBounds(sample(jets,spacing,[x/12,z/12]),b);
    }
  }
});

test('sampled curvature can exceed the original sine bound; constants remain tight', () => {
  const bands = [{qx:5,qz:0,amplitude:0.01}], s = 0.2, b = bounds(bands,s);
  let witnessed = false;
  for (let i = 0; i < 100; i++) {
    const r = sample(spectralJets(bands,s,[i*2*Math.PI/100]),s,[0,0.5]);
    if (Math.abs(r.hessian[0]) > 0.01*25) witnessed = true;
    insideBounds(r,b);
  }
  assert.ok(witnessed, 'bounds must cover the interpolant, not assume original spectral curvature');
  near(bounds([{qx:0,qz:0,amplitude:2}],1).heightM,2);
  assert.deepEqual(bounds([],1), {heightM:0,dx:0,dz:0,xx:0,xz:0,zz:0,slope:0,curvaturePerM:0});
});

test('actual authored ripple coefficients fit sampled bounds with coherent local phase packets', () => {
  const spectrum = createRippleSpectrum();
  for (const spacing of [0.003,0.012,0.04]) {
    const b = bounds(spectrum.coefficients,spacing);
    for (const anchor of [{x:4096,z:-2867.2,timeSeconds:4096},
      {x:-4096,z:2867.2,timeSeconds:-4096},{x:0,z:0,timeSeconds:0}]) {
      const phases = spectrum.phasesAt(anchor);
      const jets = spectralJets(spectrum.coefficients,spacing,phases);
      for (let x = 0; x <= 20; x++) for (let z = 0; z <= 20; z++) insideBounds(sample(jets,spacing,[x/20,z/20]),b);
    }
  }
});

test('aggregate node-error padding covers perturbed corner jets and differentiated controls', () => {
  const bands = [{qx:37,qz:-19,amplitude:0.002}], s = 0.04;
  const errors = [[1e-6,0.0001,0.0002,0.01],[2e-6,0.0002,0.0001,0.02],
    [3e-6,0.0003,0.0002,0.03],[4e-6,0.0004,0.0003,0.04]];
  const b = bounds(bands,s,{nodeErrorBounds:errors}), base = bounds(bands,s);
  for (const key of Object.keys(b)) assert.ok(b[key] >= base[key]);
  for (let seed = 0; seed < 64; seed++) {
    const jets = spectralJets(bands,s,[seed/10]).map((jet,i) => jet.map((v,k) =>
      v + errors[i][k]*Math.sin((seed+1)*(i+3)*(k+7))));
    for (let x = 0; x <= 10; x++) for (let z = 0; z <= 10; z++) insideBounds(sample(jets,s,[x/10,z/10]),b);
  }
  const shared = [1e-6,0.001,0.002,0.03];
  assert.deepEqual(bounds(bands,s,{nodeErrorBounds:shared}),
    bounds(bands,s,{nodeErrorBounds:Array.from({length:4},()=>shared)}));
  assert.ok(bounds([],s,{nodeErrorBounds:shared}).heightM > 0);
});

test('input contracts reject invalid jets, units, domains, bounds and prefixes', () => {
  const jets = Array.from({length:4},()=>[0,0,0,0]);
  for (const spacing of [0,-1,Infinity,NaN,[],[1,0]]) assert.throws(()=>sample(jets,spacing,[0,0]),RangeError);
  for (const uv of [[-0.1,0],[0,1.1],[NaN,0],[0,Infinity],[]]) assert.throws(()=>sample(jets,1,uv),RangeError);
  assert.throws(()=>sample(jets.slice(1),1,[0,0]),RangeError);
  assert.throws(()=>sample([[NaN,0,0,0],...jets.slice(1)],1,[0,0]),RangeError);
  assert.throws(()=>bounds([{qx:Infinity,qz:1,amplitude:1}],1),RangeError);
  assert.throws(()=>bounds([{qx:1e300,qz:1e300,amplitude:1e300}],1),RangeError);
  assert.throws(()=>bounds([], [1,2]),RangeError);
  assert.throws(()=>bounds([],1,{nodeErrorBounds:[0,0,0,-1]}),RangeError);
  for (const width of [0,-1,Infinity,NaN]) assert.throws(()=>taper([1,1],[2,2],width),RangeError);
  for (const prefix of ['', '_bad','bad_name','x;{}']) assert.throws(()=>rippleHermiteWgslSource(prefix),RangeError);
});

test('WGSL source is deterministic, binding-free and derives normals and taper from the height polynomial', () => {
  const source = rippleHermiteWgslSource('TestHermite');
  assert.equal(source,rippleHermiteWgslSource('TestHermite'));
  assert.match(source,/fn TestHermiteCell\(jets: array<vec4<f32>, 4>, spacingM: vec2<f32>, uv: vec2<f32>\)/);
  assert.match(source,/let c0 = vec4<f32>\(jets\[0\]\.x/);
  assert.match(source,/let c3 = vec4<f32>\(jets\[2\]\.z/);
  assert.match(source,/dot\(rows,bz\), dot\(dxRows,bz\)\/sx, dot\(rows,dbz\)\/sz/);
  assert.doesNotMatch(source,/\bfor\s*\(/);
  assert.match(source,/sample.y\*taper.x\+sample.x\*taper.y/);
  assert.match(source,/sample.z\*taper.x\+sample.x\*taper.z/);
  assert.doesNotMatch(source,/@group|@binding|texture|normal|noise|sin\(|cos\(/);
});
