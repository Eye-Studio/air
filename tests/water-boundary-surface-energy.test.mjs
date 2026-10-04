import test from 'node:test';
import assert from 'node:assert/strict';
import { surfaceEnergyBoundaryReference as oracle } from '../engine/water/surface-energy-boundary-reference.mjs';
import { surfaceEnergyReference } from '../engine/water/surface-energy-reference.mjs';

const options = { spacing: 0.008, epsilon: 0.05,
  gammaFV: 0.0728, gammaFB: 0.031, gammaBV: 0.092, gammaBF: 0.047 };
const empty = new Float64Array();
const F = new Float64Array([0,0,0,7, 0.007,0.002,0.001,8, -0.003,0.011,0.004,9]);
const B = new Float64Array([0.002,-0.006,0.003,1, 0.012,-0.004,-0.002,2]);
const close = (a, b, tolerance = 1e-17) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}; tolerance ${tolerance}`);

// Independent scalar energy implementation, no production weights/forces.
function energy(F, B, settings) {
  const s = Math.fround(settings.spacing), e = Math.fround(settings.epsilon ?? 0.05);
  const particles = [...Array.from({ length: F.length / 4 }, (_, i) => [...F.slice(i*4,i*4+3),0]),
    ...Array.from({ length: B.length / 4 }, (_, i) => [...B.slice(i*4,i*4+3),1])];
  const g = c => { const x = Math.max(c,0); return x*x / (Math.sqrt(x*x+e*e)+e); };
  let result = 0;
  for (const p of particles) {
    const sums = [0,0];
    for (const q of particles) {
      const t = Math.sqrt((p[0]-q[0])**2+(p[1]-q[1])**2+(p[2]-q[2])**2) / s;
      // Cubic spline written in spacing units rather than normalized support.
      const w = t >= 3 ? 0 : t < 1.5 ? 1 - 2*t*t/3 + 2*t**3/9 : 2*(1-t/3)**3;
      sums[q[3]] += 8*w/(27*Math.PI);
    }
    const vapor = Math.fround(settings[p[3] ? 'gammaBV' : 'gammaFV']);
    const other = Math.fround(settings[p[3] ? 'gammaBF' : 'gammaFB']);
    result += Math.PI*s*s/4 * (vapor*g(1-sums[0]-sums[1])+other*g(sums[1-p[3]]));
  }
  return result;
}

function checkGradient(f, b, settings, step = 1e-7, tolerance = 2e-10) {
  const actual = oracle(f,b,settings);
  close(actual.energy,energy(f,b,settings),1e-18);
  for (const [positions, forces, phase] of [[f,actual.forceF,0],[b,actual.forceB,1]]) {
    for (let i = 0; i < positions.length; i++) {
      if (i % 4 === 3) { assert.equal(forces[i],0); continue; }
      const plus = positions.slice(), minus = positions.slice();
      plus[i] += step; minus[i] -= step;
      const derivative = phase === 0
        ? (energy(plus,b,settings)-energy(minus,b,settings))/(2*step)
        : (energy(f,plus,settings)-energy(f,minus,settings))/(2*step);
      close(forces[i],-derivative,tolerance);
    }
  }
}

test('both fluid and boundary coordinates differentiate the full four-interface energy', () => {
  checkGradient(F,B,options);
  for (const key of ['gammaFV','gammaFB','gammaBV','gammaBF']) {
    const settings = { ...options, gammaFV:0, gammaFB:0, gammaBV:0, gammaBF:0, [key]:options[key] };
    checkGradient(F,B,settings);
  }
  checkGradient(empty,B,options); // Boundary-boundary reactions, not just F/B.
});

test('external closed form: one fluid and one boundary at one spacing', () => {
  const s = Math.fround(options.spacing), e = Math.fround(options.epsilon);
  const f = new Float64Array([0,0,0,0]), b = new Float64Array([s,0,0,0]);
  const r = oracle(f,b,options), vapor = 1-112/(243*Math.PI), other = 40/(243*Math.PI);
  const v = vapor/Math.hypot(vapor,e), o = other/Math.hypot(other,e);
  const [fv,fb,bv,bf] = ['gammaFV','gammaFB','gammaBV','gammaBF'].map(k => Math.fround(options[k]));
  const expectedForce = 4*s/81*((fv+bv)*v-(fb+bf)*o);
  const expectedEnergy = Math.PI*s*s/4*((fv+bv)*(Math.hypot(vapor,e)-e)
    +(fb+bf)*(Math.hypot(other,e)-e));
  close(r.energy,expectedEnergy,1e-18);
  for (const key of ['FV','BV']) close(r.contribution[key][0],vapor,2e-16);
  for (const key of ['FB','BF']) close(r.contribution[key][0],other,2e-16);
  close(r.forceF[0],expectedForce); close(r.forceB[0],-expectedForce);
  const missingBV = oracle(f,b,{...options,gammaBV:0});
  close(r.forceF[0]-missingBV.forceF[0],4*s/81*bv*v);
  assert.ok(Math.abs(r.forceF[0]-missingBV.forceF[0]) > 1e-5,
    'omitting BV must fail the force oracle, even if momentum is conserved');
});

test('empty boundary exactly retains homogeneous f32 parameter semantics', () => {
  const r = oracle(F,empty,options);
  const original = surfaceEnergyReference(F,{ spacing:options.spacing, mass:1,
    sigma:options.gammaFV, epsilon:options.epsilon });
  assert.deepEqual(r.contribution.FV,original.contribution);
  assert.deepEqual(r.weight.FV,original.weight);
  close(r.energy,original.energy,1e-20);
  r.forceF.forEach((v,i) => close(v,original.force[i],1e-18));
  assert.equal(r.forceB.length,0);
});

test('central pairs conserve momentum and torque under translation, rotation and permutation', () => {
  const original = oracle(F,B,options);
  const translate = p => p.map((v,i) => i%4===0 ? v+2 : i%4===1 ? v-1 : v);
  const rotate = p => p.map((v,i) => i%4===0 ? -p[i+1] : i%4===1 ? p[i-1] : v);
  const permute = p => new Float64Array([...p.slice(4),...p.slice(0,4)]);
  for (const transform of [p => p,translate,rotate,permute]) {
    const r = oracle(transform(F),transform(B),options);
    close(r.energy,original.energy,1e-18);
    [...r.netForce,...r.torque].forEach(v => close(v,0,1e-17));
    for (const key of ['forceF','forceB']) {
      const expected = transform === translate ? original[key] : transform(original[key]);
      // Translation acts on points, not vectors.
      r[key].forEach((v,i) => close(v,expected[i],1e-16));
    }
  }
});

test('zero coefficients, empty sets and coincident contacts give finite zero forces', () => {
  const zeros = {...options,gammaFV:0,gammaFB:0,gammaBV:0,gammaBF:0};
  for (const [f,b,settings] of [[F,B,zeros],[empty,empty,options],
    [new Float32Array(4),new Float64Array(8),options]]) {
    const r = oracle(f,b,settings);
    assert.ok([...r.forceF,...r.forceB].every(v => v===0));
    assert.ok(Number.isFinite(r.energy));
  }
  assert.equal(oracle(F,B,zeros).energy,0);
  checkGradient(new Float64Array(4),new Float64Array(4),options);
});

test('support and cubic branch transitions have no artificial contact force', () => {
  const s = Math.fround(options.spacing), f = new Float64Array(4);
  for (const q of [0.001,0.4999,0.5,0.5001,0.9999,1,1.0001,2]) {
    const b = new Float64Array([3*s*q,0,0,0]);
    checkGradient(f,b,options,1e-8,2e-10);
    if (q >= 1) assert.ok(oracle(f,b,options).forceF.every(v => v===0));
  }
});

test('compressed vapor contributions are softly inactive but other interfaces remain active', () => {
  const f = new Float64Array(12*4), b = new Float64Array([0.001,0,0,0,0.002,0.001,0,0]);
  const r = oracle(f,b,options);
  assert.ok([...r.contribution.FV,...r.contribution.BV].every(v => v<0));
  assert.ok([...r.weight.FV,...r.weight.BV].every(v => v===0));
  assert.ok(r.weight.FB.some(v => v>0));
  assert.ok(r.forceB.some(v => v!==0));
  checkGradient(f,b,options);
});

test('vapor contribution crossing zero uses rationalized energy and vanishing weight', () => {
  const s = Math.fround(options.spacing), f = new Float64Array(10*4);
  // Ten coincident self/neighbor samples plus one boundary tune C_FV to zero.
  const target = 27*Math.PI/8-10;
  let lo = 0, hi = 0.5;
  for (let i=0;i<60;i++) {
    const q = (lo+hi)/2, shape = 1-6*q*q+6*q**3;
    if (shape > target) lo=q; else hi=q;
  }
  const center = 3*s*(lo+hi)/2;
  const settings = {...options,gammaFB:0,gammaBV:0,gammaBF:0};
  for (const offset of [-1e-7,0,1e-7]) {
    const b = new Float64Array([center+offset,0,0,0]), r = oracle(f,b,settings);
    checkGradient(f,b,settings,1e-10,1e-11);
    if (offset < 0) { assert.equal(r.energy,0); assert.equal(r.weight.FV[0],0); }
    if (offset > 0) { assert.ok(r.energy>0); assert.ok(r.weight.FV[0]>0); }
    if (offset === 0) {
      close(r.contribution.FV[0],0,1e-15);
      close(r.weight.FV[0],0,2e-14);
      close(r.energy,0,1e-30);
    }
  }
});

test('typed local vec4/count contracts and combined work bounds reject invalid data', () => {
  for (const p of [[],new Int32Array(4),new Float64Array(3),
    new Float64Array([NaN,0,0,0]),new Float64Array([0,0,0,Infinity]),
    new Float64Array([4097,0,0,0])]) {
    assert.throws(() => oracle(p,B,options)); assert.throws(() => oracle(F,p,options));
  }
  for (const patch of [{countF:-1},{countB:3},{countF:0.5},{countB:NaN},
    {maxVisits:4},{maxVisits:0},{maxVisits:513}]) assert.throws(() => oracle(F,B,{...options,...patch}));
  assert.throws(() => oracle(new Float64Array(256*4),new Float64Array(257*4),options));
  assert.equal(oracle(new Float64Array(256*4),new Float64Array(256*4),options).forceB.length,1024);
  const f = F.slice(), b = B.slice();
  const active = oracle(f,b,{...options,countF:2,countB:1});
  assert.deepEqual(active,oracle(f.slice(0,8),b.slice(0,4),options));
  assert.deepEqual(f,F); assert.deepEqual(b,B);
});

test('all SI scalars reject nonfinite, nonnumeric, out-of-range and f32 overflow', () => {
  for (const key of ['spacing','epsilon','gammaFV','gammaFB','gammaBV','gammaBF']) {
    for (const value of [NaN,Infinity,-Infinity,'0.1',null,-1,1e40])
      assert.throws(() => oracle(F,B,{...options,[key]:value}),`${key}=${value}`);
    if (key !== 'epsilon') assert.throws(() => oracle(F,B,{...options,[key]:undefined}));
  }
  assert.deepEqual(oracle(F,B,{...options,epsilon:undefined}),oracle(F,B,options));
  for (const key of ['spacing','epsilon']) for (const value of [0,1e-50])
    assert.throws(() => oracle(F,B,{...options,[key]:value}));
  for (const key of ['gammaFV','gammaFB','gammaBV','gammaBF'])
    assert.throws(() => oracle(F,B,{...options,[key]:-1e-50}));
});
