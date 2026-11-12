import test from 'node:test';
import assert from 'node:assert/strict';
import {boundReliefFieldReferenceMotion as bound} from '../engine/world/relief-field-reference-motion.mjs';
const domain={min:0,max:1};
const input={altitudeMotion:{kind:'altitude-reference-motion',parameterDomain:domain,
  referenceAltitude:{min:100,max:101},altitudeDerivative:{min:-3,max:-2}},heightMotion:{status:'bounded',parameterDomain:domain,
    referenceHeight:{min:10,max:11},
    referenceHeightSpeed:{min:.2,max:.5}}};
test('full field subtracts terrain rate and reports conservative signed margin',()=>{
  const r=bound(input);assert.equal(r.status,'bounded');assert.equal(r.derivativeSign,-1);
  assert.ok(r.referenceFieldSpeed.min<=-3.5);assert.ok(r.referenceFieldSpeed.max>=-2.2);
  assert.ok(r.absDerivativeLower>0&&r.absDerivativeLower<=2.2);
  assert.ok(r.referenceFieldValue.min<=89&&r.referenceFieldValue.max>=91);
  assert.equal(r.firstRootCertified,false);assert.equal(r.runtimeAdmitted,false);
});
test('terrain motion can erase transversality without erasing a valid derivative enclosure',()=>{
  const r=bound({...input,heightMotion:{...input.heightMotion,referenceHeightSpeed:{min:-4,max:1}}});
  assert.equal(r.status,'bounded');assert.equal(r.derivativeSign,0);assert.equal(r.absDerivativeLower,0);
});
test('unknown components and different parameter domains cannot be combined',()=>{
  assert.equal(bound({...input,altitudeMotion:{kind:'fallback'}}).status,'unknown');
  assert.equal(bound({...input,heightMotion:{...input.heightMotion,parameterDomain:{min:0,max:2}}}).status,'unknown');
});
test('unsigned altitude may still yield a signed terrain field',()=>{
  const r=bound({...input,altitudeMotion:{...input.altitudeMotion,
    altitudeDerivative:{min:-.1,max:.1},altitudeDerivativeSign:0},
    heightMotion:{...input.heightMotion,referenceHeightSpeed:{min:.5,max:.6}}});
  assert.equal(r.status,'bounded');assert.equal(r.derivativeSign,-1);
  assert.ok(r.absDerivativeLower>0&&r.absDerivativeLower<=.4);
});
