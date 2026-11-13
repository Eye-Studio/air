import assert from 'node:assert/strict';
import vm from 'node:vm';
import {reliefFieldGpuShader} from './relief-field-gpu-probe.mjs';
import {buildTightSmoothstepBounds} from '../shaders/webgpu/tight-smoothstep-bounds.mjs';

const opaque = `  if(all(actor.weight==vec2f(1.0))&&all(mask==vec2f(0.0))){
    let field=airIvSub(altitude,actor.height);if(!airIvValid(field)){return airReliefUnknown();}
    return AirReliefFieldBounds(field,airIvInvalid(),altitude,mask,actor.height,actor.weight,airIvInvalid(),airIvInvalid(),vec4u(1u,0u,0u,0u));
  }
`;

/** OFF monolithic canonical-graph bridge, deliberately NOT split stages.
 * Restores original scalar functions, canonical atan2 endpoint enclosure and
 * full parent/camera polynomial evaluation. Unsupported domains stay UNKNOWN.
 * Source identity is not a numeric/GPU/visibility/runtime certificate. */
export function canonicalReliefFieldShader(canonical, selector, {envelopeCover = false, portableAngles = false,tightSmoothstep=false} = {}) {
  assert.equal(typeof tightSmoothstep,'boolean','Tight smoothstep option must be boolean');
  assert.equal(typeof portableAngles,'boolean','Portable angles option must be boolean');
  const window = {}; vm.runInNewContext(selector, {window});
  const {functionRange, selectStageModuleSource} = window.EngineWgslModuleSelector;
  // Existing generator pins original field and coordinate bodies before its
  // experimental transformations; restore those exact original functions.
  let source = reliefFieldGpuShader(canonical, selector, {envelopeCover});
  // portableAngles deliberately retains the changed scalar quotient policy and
  // matching finite-angle bounds. Full mix remains canonical in both modes.
  for (const name of portableAngles?['globalReliefField']:['globalReliefField', 'pointHeightCoordinate']) {
    const target = functionRange(source, name), original = functionRange(canonical, name);
    source = source.slice(0, target.start) + original.text + source.slice(target.end);
  }
  const coordinate = functionRange(source, 'airPointCoordinateBounds');
  assert.equal(coordinate.text.split('airIvFinitePointAngle(').length, 3, 'Exactly two point angles required');
  if(!portableAngles)source = source.slice(0, coordinate.start) + coordinate.text.replaceAll('airIvFinitePointAngle(', 'airIvPointAtan(') + source.slice(coordinate.end);
  const field = functionRange(source, 'airReliefFieldBounds');
  assert.equal(field.text.split(opaque).length, 2, 'Unique opaque policy block required');
  source = source.slice(0, field.start) + field.text.replace(opaque, '') + source.slice(field.end);
  if(tightSmoothstep)source=buildTightSmoothstepBounds(source,functionRange);
  return selectStageModuleSource(source, 'qaReliefFieldMain');
}

export function checkCanonicalReliefField(actual, historical) {
  assert.ok(Buffer.isBuffer(actual) && actual.length > 0 && actual.length % 240 === 0);
  const contexts = actual.length / 240; assert.equal(contexts, 2461, 'Complete recorded canonical cohort required'); assert.equal(historical.length, contexts * 160);
  let bounded = 0, unknown = 0, enclosedSamples = 0;
  for (let row = 0; row < contexts; row++) {
    const at = row * 240, policy = actual.readUInt32LE(at + 64);
    assert.ok(policy === 0 || policy === 2, 'Canonical graph cannot use opaque shortcut');
    assert.deepEqual([68,72,76].map(k => actual.readUInt32LE(at + k)), [0,0,0]);
    for (let k = 0; k < 8; k++) {
      const lo = actual.readFloatLE(at + k * 8), hi = actual.readFloatLE(at + k * 8 + 4);
      if (policy === 0) assert.deepEqual([lo, hi], [1, -1]);
      else assert.ok(Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi);
    }
    for (let sample = 0; sample < 5; sample++) {
      const start = at + 80 + sample * 32, old = (row * 5 + sample) * 32;
      assert.ok(actual.subarray(start, start + 32).equals(historical.subarray(old, old + 32)), 'Canonical scalar reference drift');
      for (let k = 0; k < 8; k++) {
        const value = actual.readFloatLE(start + k * 4); assert.ok(Number.isFinite(value));
        if (policy === 2) assert.ok(actual.readFloatLE(at + k * 8) <= value && value <= actual.readFloatLE(at + k * 8 + 4), `Canonical enclosure ${row}/${sample}/${k}`);
      }
      if (policy === 2) enclosedSamples++;
    }
    if (policy === 2) bounded++; else unknown++;
  }
  assert.ok(bounded > 0, 'All UNKNOWN is not useful canonical coverage');
  return {contexts, bounded, unknown, enclosedSamples};
}
