import assert from 'node:assert/strict';
import vm from 'node:vm';
import { actorPlateauRootsFixture, actorPlateauRootsShader, checkActorPlateauRoots } from './actor-plateau-roots.mjs';
import { appendParentLocalHitControls } from './parent-local-hit-controls.mjs';
import { buildParentLocalTrace } from '../shaders/webgpu/parent-local-trace.mjs';

export const CONTROLLED_ROOT_STRIDE = 160;
export function controlledParentFixture(uniforms, records, field) {
  return { ...appendParentLocalHitControls(actorPlateauRootsFixture(uniforms, records, field), uniforms, field),
    referenceStepLimit: 32768 };
}

export function controlledParentShader(canonical, selectorSource, count) {
  let source = actorPlateauRootsShader(canonical, selectorSource, count, {
    buildTrace: (text, range) => buildParentLocalTrace(text, range, { actorPlateau: true }), referenceStepLimit: 32768,
  });
  const once = (from, to) => {
    assert.equal(source.split(from).length, 2, 'controlled root output anchor drift'); source = source.replace(from, to);
  };
  once('terminal:vec4f, workCounts:vec4u, progress:vec4u, iterations:vec4u, }',
    'terminal:vec4f, workCounts:vec4u, progress:vec4u, iterations:vec4u, endpoints:vec4f, domains:vec4f, }');
  once('vec4u(qaRootOldSteps,qaRootNewSteps,0u,1u));',
    `vec4u(qaRootOldSteps,qaRootNewSteps,0u,1u),
    vec4f(globalReliefField(c.ro.xyz+c.rd.xyz*c.ro.w),globalReliefField(c.ro.xyz+c.rd.xyz*c.rd.w),
      globalReliefPointSample(c.ro.xyz+c.rd.xyz*c.ro.w).y,globalReliefPointSample(c.ro.xyz+c.rd.xyz*c.rd.w).y),
    vec4f(qaControlRootDomain(c.ro.xyz+c.rd.xyz*max(oldRoot,0.0)),qaControlRootDomain(c.ro.xyz+c.rd.xyz*max(newRoot,0.0))));`);
  source += `
fn qaControlRootDomain(pos:vec3f)->vec2f {
  let ll=globalReliefLatLon(globalReliefDirection(pos));
  return vec2f(globalReliefFineWeight(globalReliefFineCoordinate(ll.x,ll.y)),
    abs(globalReliefPrimaryHeight(ll.x,ll.y)-globalReliefCoarseHeight(ll.x,ll.y)));
}
`;
  const window = {}; vm.runInNewContext(selectorSource, { window });
  return window.EngineWgslModuleSelector.selectStageModuleSource(source, 'qaActorPlateauRootsMain');
}

export function checkControlledParentRoots(fixture, bytes) {
  assert.equal(bytes.length, fixture.cases.length * CONTROLLED_ROOT_STRIDE);
  const base = Buffer.alloc(fixture.cases.length * 128);
  fixture.cases.forEach((c, i) => bytes.copy(base, i * 128, i * CONTROLLED_ROOT_STRIDE, i * CONTROLLED_ROOT_STRIDE + 128));
  const result = checkActorPlateauRoots(fixture, base);
  const controls = [];
  for (let i = 0; i < fixture.cases.length; i++) {
    const c = fixture.cases[i]; if (!c.constructedControl) continue;
    const at = i * CONTROLLED_ROOT_STRIDE;
    const values = Array.from({ length: 8 }, (_, k) => bytes.readFloatLE(at + 128 + k * 4));
    assert.ok(values.every(Number.isFinite), 'finite control observations required');
    const oldKind = bytes.readUInt32LE(at + 32), newKind = bytes.readUInt32LE(at + 36);
    const bracket = values[0] > 0 && values[1] < 0;
    const hit = oldKind >= 5 && oldKind <= 7 && newKind >= 5 && newKind <= 7;
    const domain = c.controlRole === 'fine-interior' ? values[4] === 1 && values[6] === 1
      : c.controlRole === 'fine-blend' ? values[4] > .05 && values[4] < .95 && values[6] > .05 && values[6] < .95
        && values[5] > .001 && values[7] > .001
      : c.controlRole === 'point-support-entry' ? values[2] === 0 && values[3] > .95 : false;
    controls.push({ name: c.name, role: c.controlRole, bracket, hit, domain, values, accepted: bracket && hit && domain });
  }
  assert.equal(controls.length, 6);
  for (const role of ['fine-interior', 'fine-blend', 'point-support-entry']) assert.equal(controls.filter(c => c.role === role).length, 2);
  return { ...result, controls, passed: result.passed && controls.every(c => c.accepted),
    status: result.passed && controls.every(c => c.accepted) ? 'observed-agreement' : 'control-or-root-gate-open',
    scope: 'Completed classifications/residuals plus actual sign-bracket/domain controls; not continuous first-root or image/cost acceptance' };
}
