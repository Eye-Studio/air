import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buildOrbitalShellBoundaryFixture} from '../tools/orbital-shell-boundary-fixture.mjs';
import {orbitalShellBoundaryWGSL} from '../shaders/webgpu/orbital-shell-boundary.mjs';
import {orbitalShellBoundaryCases,referenceOrbitalShellBoundary} from '../tools/orbital-shell-reference.mjs';

test('fixture owns f32 inputs, independent closed-interval roots and explicit unresolved classifications', () => {
  const f=buildOrbitalShellBoundaryFixture(), cases=orbitalShellBoundaryCases();
  assert.equal(f.input_stride,352); assert.equal(f.record_stride,816);
  assert.equal(f.names.length,cases.length*2);
  assert.equal(f.inputs.length,f.names.length*88);
  assert.equal(f.expected.length,f.names.length);
  assert.ok(f.inputs.every(Number.isFinite));
  assert.ok(f.expected.flat().every(Number.isFinite));
  for(let i=0;i<cases.length;i++) {
    const c=cases[i],root=referenceOrbitalShellBoundary(c),status=c.expectedStatus;
    const row=f.inputs.slice(i*176,i*176+20);
    assert.deepEqual(row.slice(0,3),c.origin);
    assert.deepEqual(row.slice(4,7),c.direction);
    assert.equal(row[8],c.majorRadius);assert.equal(row[9],c.radius);
    assert.equal(row[10],c.feature==='inner'?1:2);
    assert.equal(f.expected[2*i][0],status);
    if(status===0) assert.equal(root,null,'a declared miss must have no independent in-range root');
    if(status===1) {
      assert.ok(root);assert.equal(f.expected[2*i][1],root.t*.01);
      assert.deepEqual(f.expected[2*i+1].slice(0,3),root.normal);
    }
  }
  assert.ok(cases.some(c=>c.expectedHit&&c.expectedStatus===2),'geometric hits cannot be relabelled clear for grazing');
  assert.ok(cases.some(c=>c.expectedStatus===1&&referenceOrbitalShellBoundary(c).t<.002));
});

test('actual compute shader contains the entire shared kernel and fixed independent outputs', () => {
  const f=buildOrbitalShellBoundaryFixture();
  assert.equal(f.shader.split(orbitalShellBoundaryWGSL).length,2);
  assert.equal(f.sourceSha256,createHash('sha256').update(orbitalShellBoundaryWGSL).digest('hex'));
  assert.match(f.shader,/let h = orbitalShellBoundaryLocal\(c.o.xyz,c.d.xyz,c.params.x,c.params.y,u32\(c.params.z\),c.o.w,c.d.w\)/);
  assert.match(f.shader,/actualError > h.error/);
  assert.match(f.shader,/outputs\[2u\*gid.x\] = cases\[gid.x\].expected/);
  assert.doesNotMatch(f.shader,/outputs\[2u\*gid.x\+1u\] = c.expected/);
});

test('legacy cutoff control changes only one launch bound, never inputs or expected answers', () => {
  const f=buildOrbitalShellBoundaryFixture(),n=buildOrbitalShellBoundaryFixture({negative:true});
  assert.deepEqual(n.inputs,f.inputs); assert.deepEqual(n.expected,f.expected);assert.deepEqual(n.names,f.names);
  assert.equal(n.shader.replace('var lo = max(tMin, 0.05);','var lo = tMin;'),f.shader);
});

test('cancellation-budget control retains all oracle inputs and changes only its arithmetic envelope', () => {
  const f=buildOrbitalShellBoundaryFixture(),n=buildOrbitalShellBoundaryFixture({profileBudgetNegative:true});
  assert.deepEqual(n.inputs,f.inputs); assert.deepEqual(n.expected,f.expected);assert.deepEqual(n.names,f.names);
  assert.equal(n.shader.replace('* max(radius, profile0 + tMax);','* max(radius, radialBudget + abs(o.y) + reach);'),f.shader);
  assert.throws(()=>buildOrbitalShellBoundaryFixture({negative:true,profileBudgetNegative:true}),/Choose one/);
});

test('near-wall kernel has explicit uncertainty and original-ray clipping, no shifted origin or global scene dependency', () => {
  assert.match(orbitalShellBoundaryWGSL,/result.status = ORBITAL_SHELL_UNRESOLVED/);
  assert.match(orbitalShellBoundaryWGSL,/slopeLower > 0.25/);
  assert.match(orbitalShellBoundaryWGSL,/first < -residualError && last > residualError/);
  assert.match(orbitalShellBoundaryWGSL,/result.error = \(residualError \+ residual\) \/ slopeLower/);
  assert.match(orbitalShellBoundaryWGSL,/xBound \* \(2.0 \* major \+ xBound\) \+ zBound \* zBound/);
  assert.match(orbitalShellBoundaryWGSL,/max\(radius, radialBudget \+ abs\(o.y\) \+ reach\)/);
  assert.match(orbitalShellBoundaryWGSL,/feature == 2u/);
  assert.doesNotMatch(orbitalShellBoundaryWGSL,/uCamPos|uBodyCenter|@group|traceScene|0\.05/);
});


