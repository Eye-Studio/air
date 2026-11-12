import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {boundPackedLodAltitudeMotion as bound} from '../engine/terrain/lod-packed-altitude-motion.mjs';
import {boundRadialAltitudeReferenceError} from '../engine/world/radial-altitude-reference-error.mjs';
const input=()=>({cameraPosition:[0,100,0],bodyCenter:[0,-6371000,0],bodyRadius:6371000,cameraHeight:100,
  origin:[0,100,0],direction:[0,-1,0],t0:1,t1:10});
test('packed camera-relative input uses shared F32 admission and separate value envelope',()=>{
  const r=bound(input());assert.equal(r.kind,'altitude-reference-motion');assert.equal(r.altitudeDerivativeSign,-1);
  assert.ok(r.altitudeDerivative.min<=-1&&r.altitudeDerivative.max>=-1);
  assert.ok(r.roundedAltitudeEnvelope.min<=90&&r.roundedAltitudeEnvelope.max>=99);
  assert.equal(r.referenceValueErrorUpperM,boundRadialAltitudeReferenceError(input()).errorUpperM);
  assert.equal(r.gpuCertified,false);
  assert.equal(r.referenceArithmetic,'outward-f64-reference-v1');
  assert.match(r.parameterContract,/Actual F32/);
  assert.equal(r.runtimeAdmitted,false);
});

test('real-reference bounds retain the same outward F32 parameter domain as the error model',()=>{
  const r=bound({...input(),t0:.01,t1:.02});
  assert.equal(r.kind,'altitude-reference-motion');
  assert.ok(r.parameterDomain.min<=Math.fround(.01));
  assert.ok(r.parameterDomain.max>=Math.fround(.02));
  assert.ok(r.parameterDomain.min<.01);
});

test('long segment variation is never substituted for arithmetic error in the packed bridge',()=>{
  const args={...input(),t1:1000},r=bound(args);
  assert.equal(r.kind,'altitude-reference-motion');
  assert.ok(r.roundedAltitudeEnvelope.max-r.roundedAltitudeEnvelope.min>990);
  assert.ok(r.referenceValueErrorUpperM>0&&r.referenceValueErrorUpperM<1);
  assert.equal(r.runtimeAdmitted,false);
});
test('non-uploaded-F32 and unsupported source domains never issue a bound',()=>{
  for(const args of [{}, {...input(),bodyRadius:6371000.1},{...input(),direction:[0,-1/3,0]},
    {...input(),t1:1e8},{...input(),bodyCenter:[0,100,0]}])assert.equal(bound(args).kind,'fallback');
});
test('unsigned packed motion is explicit and preserves its separate value error contract',()=>{
  const args={...input(),direction:[0,0,0]};
  assert.equal(bound(args).kind,'fallback');
  const r=bound(args,{requireSigned:false});assert.equal(r.kind,'altitude-reference-motion');
  assert.equal(r.altitudeDerivativeSign,0);assert.equal(r.altitudeAbsDerivativeMin,0);
  assert.equal(r.referenceValueErrorUpperM,boundRadialAltitudeReferenceError(args).errorUpperM);
  assert.throws(()=>bound(args,{requireSigned:0}),TypeError);
});
test('reference algebra remains tied to the current rational altitude source shape',()=>{
  const source=readFileSync(new URL('../shaders/webgpu/global-relief.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const start=source.indexOf('fn globalReliefRadialAltitude('),end=source.indexOf('\n}',start)+2;
  assert.equal(source.slice(start,end),`fn globalReliefRadialAltitude(pos: vec3f) -> f32 {
  let R = uGravityBodyRadius();
  let up = normalize(uCamPos() - uBodyCenter());
  let d = pos - uCamPos();
  let vertical = dot(d, up);
  let tangent = d - up * vertical;
  let camH = uCameraHeight() + vertical;
  let tt = dot(tangent, tangent);
  return (camH * (2.0 * R + camH) + tt) / (sqrt((R + camH) * (R + camH) + tt) + R);
}`);
});
