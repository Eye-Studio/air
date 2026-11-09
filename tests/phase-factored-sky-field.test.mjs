import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createPhaseFactoredSkyBakeWGSL, createPhaseFactoredSkyConsumerWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';
import {createDiffuseSkyFieldConsumerWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';

const h = await loadRayTransport('glass'), selector = h.window.EngineWgslModuleSelector;
const canonical = h.manifest.buildRayPassWGSL(h.ray, 'indirect', {maxSpheres:1, worldGeometry:true,
  orbitalGeometry:false, primaryWater:false, globalRelief:false, cloudTransport:false, pruneStageFunctions:false});
const options = {canonical, functionRange:selector.functionRange, selectStageModuleSource:selector.selectStageModuleSource};
const fn = (source, name) => selector.functionRange(source, name).text;

test('phase-free bake preserves the canonical integration loops and changes only the constant source coefficient', () => {
  // A model evolution needs a new factorization/accuracy review, not just a
  // source-history migration that leaves this qualification implicitly valid.
  assert.equal(createHash('sha256').update(fn(canonical,'integrateAtmosphereSegmentAt')).digest('hex'),
    'db1f020e6a7ae89507a497fcbc7a401f791d22269ae92f757e0787b41fd89c11');
  const bake = createPhaseFactoredSkyBakeWGSL(options);
  const expected = fn(canonical, 'integrateAtmosphereSegmentAt')
    .replace('fn integrateAtmosphereSegmentAt(', 'fn integratePhaseFreeAtmosphereSegmentAt(')
    .replace('let scatterCoeff = betaR * phaseR + betaM * phaseM;', 'let scatterCoeff = vec3f(1.0);');
  assert.equal(fn(bake, 'integratePhaseFreeAtmosphereSegmentAt'), expected);
  for (const name of ['atmosphereDensity','opticalDepthToSun','heightAboveGravityBody'])
    assert.equal(fn(bake, name), fn(canonical, name), name);
  assert.doesNotMatch(bake, /fn integrateAtmosphereSegmentAt\(/);
});

test('analytic phase reconstruction preserves every exact-fallback branch and takes coefficients from canonical source', () => {
  const source = createPhaseFactoredSkyConsumerWGSL(options);
  const ordinary = createDiffuseSkyFieldConsumerWGSL(options);
  assert.equal(fn(source,'getDiffuseSkyColorAtExact'), fn(ordinary,'getDiffuseSkyColorAtExact'));
  assert.equal(fn(source,'getDiffuseSkyColorAt').replace(' * diffuseSkyPhaseCoefficient(rd)', ''), fn(ordinary,'getDiffuseSkyColorAt'));
  const integral = fn(canonical,'integrateAtmosphereSegmentAt');
  const block = integral.slice(integral.indexOf('  let betaR = '), integral.indexOf('\n  let stepLen = '));
  assert.ok(fn(source,'diffuseSkyPhaseCoefficient').includes(block));
  assert.throws(() => createPhaseFactoredSkyBakeWGSL({...options, functionRange:undefined}), /selector/);
  assert.throws(() => createPhaseFactoredSkyBakeWGSL({...options,
    canonical:canonical.replace(integral, integral.replace('let scatterCoeff = betaR * phaseR + betaM * phaseM;', 'let scatterCoeff = betaR;'))}), /factor changed/);
});

test('constant RGB scattering coefficient factors across arbitrary weighted segments without changing energy', () => {
  for (const density of [0,0.1,1,2]) for (const mu of [-1,-0.5,0,0.8,1]) {
    const g=0.76, phaseR=0.0596831*(1+mu*mu), phaseM=0.0795775*(1-g*g)/Math.max(1+g*g-2*g*mu,0.001)**1.5;
    const coefficient=[5.802e-6,13.558e-6,33.100e-6].map(betaR => density*(betaR*phaseR+5e-6*phaseM));
    const weights=Array.from({length:12},(_,i)=>[Math.exp(-i/3),Math.exp(-i/4),Math.exp(-i/5)]);
    for(let c=0;c<3;c++) {
      const original=weights.reduce((sum,w)=>sum+w[c]*coefficient[c],0);
      const factored=weights.reduce((sum,w)=>sum+w[c],0)*coefficient[c];
      assert.ok(Math.abs(original-factored) <= Math.max(1e-20, original*1e-14));
    }
  }
});
