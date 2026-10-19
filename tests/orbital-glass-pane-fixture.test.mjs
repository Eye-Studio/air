import test from 'node:test';
import assert from 'node:assert/strict';
import {orbitalGlassPaneWGSL} from '../shaders/webgpu/orbital-glass-pane.mjs';
import {orbitalShellBoundaryWGSL} from '../shaders/webgpu/orbital-shell-boundary.mjs';
import {dielectricInterfaceWGSL} from '../shaders/webgpu/dielectric-interface.mjs';
import {orbitalGlassPaneCases,buildOrbitalGlassPaneFixture} from '../tools/orbital-glass-pane-fixture.mjs';

test('pane composes the actual shared root and dielectric kernels once',()=>{
  assert.equal(orbitalGlassPaneWGSL.split(orbitalShellBoundaryWGSL).length,2);
  assert.equal(orbitalGlassPaneWGSL.split(dielectricInterfaceWGSL).length,2);
  assert.match(orbitalGlassPaneWGSL,/dielectricInterface\(direction,geometricNormal,airIor,glassIor\)/);
  assert.match(orbitalGlassPaneWGSL,/dielectricInterface\(entry.transmitted,-boundary.normal,glassIor,airIor\)/);
  assert.match(orbitalGlassPaneWGSL,/orbitalShellBoundaryLocal\(firstPoint,entry.transmitted,major,nextRadius,nextFeature,0.0,0.5\)/);
  assert.doesNotMatch(orbitalGlassPaneWGSL,/1\.035|1\.12|cameraInside|shellStep|traceScene|0\.78|0\.42/);
});

test('independent pane oracles preserve real wall path, all pending energy and boundary identity',()=>{
  const cases=orbitalGlassPaneCases();assert.equal(cases.length,12);
  for(const c of cases){
    assert.ok(Math.abs(c.reflected+c.transmitted+c.pending-1)<1e-14);
    assert.ok(c.pending>0,'an internal reflected branch exists and may not be dropped');
    assert.ok(c.hit.t>.079&&c.hit.t<.2);assert.equal(c.next,3-c.feature);
  }
  const normal=cases[0];assert.ok(Math.abs(normal.reflected-.04)<1e-14);
  assert.ok(Math.abs(normal.transmitted-.9216)<1e-14);
  assert.ok(Math.abs(normal.pending-.0384)<1e-14);
});

test('unresolved outputs preserve incoming position uncertainty and pending medium',()=>{
  const start=orbitalGlassPaneWGSL.indexOf('result.error = firstError;');
  assert.ok(start>0&&start<orbitalGlassPaneWGSL.indexOf('if (entry.status == DIELECTRIC_CRITICAL)'));
  assert.match(orbitalGlassPaneWGSL,/result.pendingFlux = 1.0;/);
  assert.match(orbitalGlassPaneWGSL,/result.exitPoint = firstPoint;/);
  assert.match(orbitalGlassPaneWGSL,/result.pendingMedium = 1u;/);
  assert.match(orbitalGlassPaneWGSL,/boundary.status != ORBITAL_SHELL_HIT\) \{ return result; \}/);
  assert.match(orbitalGlassPaneWGSL,/result.pendingDirection = exit.reflected;/);
  assert.match(orbitalGlassPaneWGSL,/result.pendingFlux = entry.transmittance \* exit.fresnel;/);
});

test('GPU fixture contains the real composition and fixed oracle answers; pending-negative changes only one weight',()=>{
  const f=buildOrbitalGlassPaneFixture(),n=buildOrbitalGlassPaneFixture({negative:true});
  assert.equal(f.names.length,60);assert.equal(f.inputs.length,60*88);
  assert.ok(f.inputs.every(Number.isFinite));assert.ok(f.expected.flat().every(Number.isFinite));
  assert.equal(f.shader.split(orbitalGlassPaneWGSL).length,2);
  assert.deepEqual(n.inputs,f.inputs);assert.deepEqual(n.expected,f.expected);
  assert.equal(n.shader.replace('result.pendingFlux = 0.0;','result.pendingFlux = entry.transmittance * exit.fresnel;'),f.shader);
  assert.match(f.shader,/h.reflectedFlux\+h.transmittedFlux\+h.pendingFlux/);
});


