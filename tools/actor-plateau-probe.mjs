import assert from 'node:assert/strict';
import vm from 'node:vm';
import { composedReliefFixture } from './composed-relief-probe.mjs';
import { buildActorPlateauTrace } from '../shaders/webgpu/actor-plateau-trace.mjs';
import { buildComposedReliefEnvelope } from '../engine/world/composed-relief-envelope.mjs';

/** Derived controls move along the actual packed actor east; captured rays stay exact. */
export function actorPlateauFixture(uniforms, records, field) {
  const result = composedReliefFixture(uniforms, records, field);
  const actor = field.readFloatLE(15 * 4);
  assert.ok(Number.isSafeInteger(actor) && actor >= 0 && (actor + 11) * 4 <= field.length);
  const east = [8, 9, 10].map(k => field.readFloatLE((actor + k) * 4));
  assert.ok(east.every(Number.isFinite) && Math.hypot(...east) > 0);
  result.contexts = result.contexts.map(context => {
    const { bound, ...rest } = context;
    const zero = rest.direction.every(v => v === 0);
    return zero ? { ...rest, direction: [...east], derivedControl: true,
      directionSource: 'packed actor east', originalDirection: [...rest.direction] } : rest;
  });
  // Direction-derived controls need fresh domains; the original zero-ray bounds
  // cannot qualify their new sample positions. This CPU model is not GPU proof.
  const model = buildComposedReliefEnvelope(new Float32Array(field.buffer.slice(field.byteOffset, field.byteOffset + field.length)));
  for (const context of result.contexts.filter(context => context.derivedControl)) {
    const domain = model.querySegment(context);
    assert.equal(domain.status, 'bounded', `Derived control domain: ${context.name}`);
    if (context.name === 'actor-blend') {
      assert.ok(domain.actor.weight.min > .05 && domain.actor.weight.max < .95);
    }
    if (context.name === 'camera-correction') {
      assert.ok(domain.camera.weight.min * domain.mask.min > .0025);
    }
    context.controlDomain = domain;
  }
  const input = Buffer.from(result.input);
  result.cases.forEach((c, i) => result.contexts[c.context].direction.forEach((v, k) => input.writeFloatLE(v, i * 48 + 16 + k * 4)));
  return { ...result, input, scope: '2457 actual-derived contexts and four direction-derived controls; not captured control rays or timing evidence' };
}

export function actorPlateauShader(canonical, selectorSource, count) {
  assert.ok(Number.isSafeInteger(count) && count > 0 && count <= 1000000);
  const window = {};
  vm.runInNewContext(selectorSource, { window });
  const { functionRange, selectStageModuleSource } = window.EngineWgslModuleSelector;
  const original = functionRange(canonical, 'globalReliefTraceSample');
  let source = buildActorPlateauTrace(canonical, functionRange);
  assert.ok(!source.includes('actorPlateauOriginalTrace') && !source.includes('qaActorPlateauMain'));
  source += '\n' + original.text.replace('fn globalReliefTraceSample(', 'fn actorPlateauOriginalTrace(') + `
struct QaActorPlateauCase { ro:vec4f, rd:vec4f, time:vec4f, }
struct QaActorPlateauOutput { originalTrace:vec4f, candidateTrace:vec4f, guardInfo:vec4f, localInfo:vec4f, rateInfo:vec4f, heightInfo:vec4f, }
@group(1) @binding(0) var<storage,read> qaActorPlateauCases:array<QaActorPlateauCase>;
@group(1) @binding(1) var<storage,read_write> qaActorPlateauOutput:array<QaActorPlateauOutput>;
@compute @workgroup_size(64) fn qaActorPlateauMain(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=${count}u || gid.y!=0u || gid.z!=0u){return;}
  let c=qaActorPlateauCases[gid.x];
  let pos=c.ro.xyz+c.rd.xyz*c.time.x;
  let R=uGravityBodyRadius();
  let rdLen=length(c.rd.xyz);
  let bodyRayOrigin=normalize(uCamPos()-uBodyCenter())*(R+uCameraHeight())+c.ro.xyz-uCamPos();
  let tangentSpeed=min(rdLen,length(cross(bodyRayOrigin,c.rd.xyz))/(R+globalRelief[4]));
  let d=u32(globalRelief[15]);
  let camera=u32(globalRelief[d+37u]);
  let actorDistance=globalReliefPointTraceDistance(d,pos);
  let cameraDistance=globalReliefPointTraceDistance(camera,pos);
  var admitted=0.0;
  if(globalRelief[0]==4.0 && actorDistance<=1.0 && cameraDistance<=1.0) {
    let local=actorPlateauTrace(pos,c.rd.xyz,tangentSpeed,d);
    admitted=select(0.0,1.0,local.w==1.0);
  }
  let oldTrace=actorPlateauOriginalTrace(pos,c.rd.xyz,tangentSpeed);
  let newTrace=globalReliefTraceSample(pos,c.rd.xyz,tangentSpeed);
  var oldRate=oldTrace.y*rdLen;
  if(globalRelief[0]>=3.0 && oldTrace.w<0.5) {
    oldRate=min(oldRate,rdLen+sqrt(max(0.0,oldTrace.y*oldTrace.y-1.0))*tangentSpeed);
  }
  var newRate=newTrace.y*rdLen;
  if(globalRelief[0]>=3.0 && newTrace.w<0.5) {
    newRate=min(newRate,rdLen+sqrt(max(0.0,newTrace.y*newTrace.y-1.0))*tangentSpeed);
  }
  let ll=globalReliefLatLon(globalReliefDirection(pos));
  qaActorPlateauOutput[gid.x]=QaActorPlateauOutput(
    oldTrace,newTrace,
    vec4f(actorDistance,cameraDistance,admitted,globalReliefPointSample(pos).y),
    vec4f(globalReliefPointActorMask(pos),globalReliefPointSampleAt(camera,pos).y,rdLen,tangentSpeed),
    vec4f(oldRate,newRate,0.0,1.0),
    vec4f(globalReliefSampleHeight(ll.x,ll.y),globalReliefPointSample(pos).x,globalReliefPointSampleAt(camera,pos).x,1.0));
}
`;
  source = selectStageModuleSource(source, 'qaActorPlateauMain');
  // The shared selector prunes functions, not binding declarations. Remove only
  // unused canonical resources; QA buffers and the two actual scene inputs stay.
  const declaration = /@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:[^;]+;/g;
  for (const match of [...source.matchAll(declaration)]) {
    const [, group, binding, name] = match;
    if ((group === '0' && ['0', '18'].includes(binding)) || name.startsWith('qaActorPlateau')) continue;
    const rest = source.replace(match[0], '');
    assert.ok(!new RegExp(`\\b${name}\\b`).test(rest), `Unexpected reachable resource ${name}`);
    source = rest;
  }
  return source;
}

export function checkActorPlateau(fixture, actual) {
  assert.ok(Buffer.isBuffer(actual));
  assert.ok(Array.isArray(fixture.cases) && fixture.cases.length > 0);
  assert.equal(actual.length, fixture.cases.length * 96);
  const counts = { points: fixture.cases.length, admitted: 0, rejected: 0, actorBlend: 0, cameraCorrection: 0 };
  fixture.cases.forEach((c, i) => {
    const name = fixture.contexts[c.context]?.name;
    assert.equal(typeof name, 'string');
    const at = i * 96;
    const v = Array.from({ length: 24 }, (_, k) => actual.readFloatLE(at + k * 4));
    assert.ok(v.every(Number.isFinite), `nonfinite row ${i}`);
    assert.equal(actual.readUInt32LE(at), actual.readUInt32LE(at + 16), `field bits row ${i}`);
    assert.ok(v[10] === 0 || v[10] === 1, `admission row ${i}`);
    assert.ok(v[14] > 0 && v[15] >= 0 && v[15] <= v[14], `ray rates row ${i}`);
    assert.equal(v[18], 0); assert.equal(v[19], 1);
    assert.equal(v[23], 1, `height write marker row ${i}`);
    if (v[10] === 1) {
      counts.admitted++;
      assert.ok(v[8] <= 1 && v[9] <= 1);
      assert.equal(v[3], 0); assert.equal(v[7], 1);
      assert.equal(v[11], 1); assert.equal(v[12], 0);
      assert.ok(v[16] > 0 && v[17] > 0 && v[17] < v[16], `strict rate improvement row ${i}`);
      assert.ok(v[5] > 0);
      assert.equal(v[17], Math.fround(v[5] * v[14]), `candidate rate coupling row ${i}`);
      assert.ok(v[6] > 1 && v[6] < 1e20);
    } else {
      counts.rejected++;
      assert.ok(actual.subarray(at, at + 16).equals(actual.subarray(at + 16, at + 32)), `rejected trace bits row ${i}`);
      assert.equal(actual.readUInt32LE(at + 64), actual.readUInt32LE(at + 68), `rejected rate bits row ${i}`);
    }
    if (name === 'actor-blend') {
      assert.ok(v[11] > .05 && v[11] < .95);
      assert.ok(Math.abs(v[21] - v[20]) * v[11] > .001, `active actor contrast row ${i}`);
      assert.equal(v[10], 0); counts.actorBlend++;
    }
    if (name === 'camera-correction') {
      assert.ok(v[13] * v[12] > .0025);
      assert.ok(Math.abs(v[22] - v[20]) * v[13] * v[12] > .001, `active camera contrast row ${i}`);
      assert.equal(v[10], 0); counts.cameraCorrection++;
    }
  });
  assert.ok(counts.admitted > 0 && counts.rejected > 0 && counts.actorBlend > 0 && counts.cameraCorrection > 0, 'nontrivial admission and retained controls required');
  return { ...counts, diagnosticOnly: true, runtimeAdmitted: false,
    scope: 'Trace contract observation, not a uniform numerical certificate, completed traversal, image or performance acceptance' };
}
