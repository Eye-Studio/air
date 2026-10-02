import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { makeFluidFixtures } from './liquid-fluid-fixture.mjs';
import { createGlassVessel, advanceVesselPose } from '../../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../../engine/water/motion-packet.mjs';
import { stepLiquid } from '../../engine/water/liquid-step.mjs';

const zero = { x: 0, y: 0, z: 0 };
const vec = a => ({ x: a[0], y: a[1], z: a[2] });
const quat = a => ({ x: a[0], y: a[1], z: a[2], w: a[3] });
const xyz = a => a.flatMap((v, i) => i % 4 === 3 ? [] : [v]);

export function rootVessel(parameters) {
  return {
    kind: 'hollow-cylinder', innerRadius: parameters[4], outerRadius: parameters[5],
    height: parameters[6], bottomThickness: parameters[7],
    previousPose: { position: vec(parameters.slice(12, 15)), orientation: quat(parameters.slice(16, 20)) },
    pose: { position: vec(parameters.slice(20, 23)), orientation: quat(parameters.slice(24, 28)) },
    linearVelocity: { ...zero }, angularVelocity: { ...zero },
  };
}

export function makeRootFixtures() {
  const bases = makeFluidFixtures();
  const find = name => bases.find(f => f.name === name);
  function make(name, base, intents, { empty = false } = {}) {
    const positions = empty ? [] : [...base.positions];
    const velocities = empty ? [] : [...base.velocities];
    const vesselState = [...base.vesselState];
    vesselState[9] = Math.fround(.155);
    vesselState[10] = 11; vesselState[11] = 12;
    let previousPose = { position: vec(vesselState.slice(0, 3)), orientation: quat(vesselState.slice(4, 8)) };
    let p = [...positions], v = [...velocities], failed = false, seconds = vesselState[8] + vesselState[9];
    let body = [...vesselState];
    const substeps = [], expectedFlags = [], expectedVesselHistory = [], expectedParticleHistory = [];
    for (const intent of intents) {
      const dt = intent.dt ?? 1 / 120;
      const linear = intent.linear ?? zero, angular = intent.angular ?? zero;
      const vessel = createGlassVessel({ innerRadius: base.parameters[4],
        wallThickness: base.parameters[5] - base.parameters[4], height: base.parameters[6],
        bottomThickness: base.parameters[7], ...previousPose });
      if (dt > 0) advanceVesselPose(vessel, { linearVelocity: linear, angularVelocity: angular }, dt);
      const parameters = Array.from(packLiquidMotionParameters({ vessel, dt,
        gravity: intent.gravity ?? { x: 0, y: -9.81, z: 0 }, radius: base.parameters[8],
        tolerance: base.parameters[9], authoredAngularPath: Math.hypot(angular.x, angular.y, angular.z) * dt }));
      const packedVessel = rootVessel(parameters);
      if (intent.rejectPreviousPosition) parameters[12] = Math.fround(parameters[12] + .01);
      if (intent.rejectPreviousQuaternion) {
        parameters.splice(16, 4, 0, 0, 0, 1);
        parameters[10] = Math.fround(.01);
      }
      previousPose = structuredClone(packedVessel.pose);
      const density = { ...base.density };
      const step = { parameters, limits: [positions.length / 4, 8192, 0, 0], density };
      if (intent.failDensityIteration != null) step.failDensityIteration = intent.failDensityIteration;
      if (intent.injectWorkOverflow) step.injectWorkOverflow = true;
      substeps.push(step);
      failed ||= intent.failDensityIteration != null || intent.rejectPreviousPosition === true
        || intent.rejectPreviousQuaternion === true || intent.injectWorkOverflow === true;
      if (!failed && dt > 0) {
        if (p.length) {
          const result = stepLiquid({ positions: xyz(p), velocities: xyz(v), vessel: packedVessel,
            origin: zero, dt: parameters[3], gravity: vec(parameters.slice(0, 3)),
            particleMass: density.mass, restDensity: density.restDensity, smoothingRadius: density.h,
            epsilon: density.epsilon, densityIterations: density.iterations,
            radius: parameters[8], collisionTolerance: parameters[9],
            maxNeighborVisits: density.maxVisits * (p.length / 4) * density.iterations * 8 });
          if (!result.ok) throw new Error(`${name}: unresolved CPU root oracle: ${result.reason}`);
          p = p.map((w, i) => i % 4 === 3 ? w : Math.fround(result.positions[Math.floor(i / 4) * 3 + i % 4]));
          v = v.map((w, i) => i % 4 === 3 ? w : Math.fround(result.velocities[Math.floor(i / 4) * 3 + i % 4]));
        }
        seconds += parameters[3];
        body = [...parameters.slice(20, 23), vesselState[3], ...parameters.slice(24, 28),
          Math.fround(seconds), Math.fround(seconds - Math.fround(seconds)), vesselState[10], vesselState[11]];
      }
      expectedFlags.push(failed ? 1 : 0);
      expectedVesselHistory.push([...body]);
      expectedParticleHistory.push([...p, ...v]);
    }
    return { name, positions, velocities, vesselState, substeps, expectFailure: failed,
      expected: failed ? [...positions, ...velocities] : [...p, ...v],
      expectedVessel: failed ? [...vesselState] : body, expectedFlags, expectedVesselHistory, expectedParticleHistory };
  }
  const gravity = find('free-gravity-low-mass'), compressed = find('compressed-8-near-floor');
  const wide = { ...gravity, positions: [], velocities: [], density: { ...gravity.density, mass: Math.fround(.0001) } };
  for (let i = 0; i < 65; i++) {
    wide.positions.push(Math.fround((i % 13 - 6) * .004), Math.fround(.06), Math.fround((Math.floor(i / 13) - 2) * .004), i + 1);
    wide.velocities.push(0, 0, 0, -(i + 1));
  }
  const move = { linear: { x: .03, y: .01, z: 0 }, angular: { x: 0, y: 0, z: .1 } };
  return [
    make('root-gravity-three', gravity, [{}, {}, {}]),
    make('root-compressed-three', compressed, [{}, {}, {}]),
    make('root-move-then-pause', compressed, [move, move, { dt: 0 }]),
    make('root-pause-then-move', compressed, [{ dt: 0 }, move]),
    make('root-late-failure-then-success', compressed, [{}, { failDensityIteration: 2 }, {}]),
    make('root-empty-move-then-pause', gravity, [move, { dt: 0 }], { empty: true }),
    make('root-sixteen-gravity', gravity, Array.from({ length: 16 }, () => ({}))),
    make('root-paused-compressed', compressed, [{ dt: 0 }, { dt: 0 }]),
    make('root-multiple-workgroups', wide, [{}, {}, {}]),
    make('root-mismatched-previous-position', gravity, [move, { rejectPreviousPosition: true }], { empty: true }),
    make('root-mismatched-previous-quaternion', gravity, [move, { rejectPreviousQuaternion: true }], { empty: true }),
    make('root-counter-overflow-rollback', compressed, [{}, { injectWorkOverflow: true }, {}]),
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw new Error('root fixture JSON output required');
  const fixtures = makeRootFixtures(), json = JSON.stringify(fixtures, null, 2);
  if (json.includes('null') || json.includes('NaN')) throw new Error('nonfinite root fixture');
  fs.writeFileSync(process.argv[2], json);
  console.log(`wrote ${fixtures.length} root fixtures`);
}
