import { readFile, writeFile } from 'node:fs/promises';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { advanceVesselPose, vesselSignedDistance } from '../../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../../engine/water/motion-packet.mjs';
import { validateGlassSequence } from './glass-sequence-contract.mjs';

const [mode, path, resultsPath] = process.argv.slice(2);
const scene = createGlassLiquidScene();
if (mode === 'create') {
  const frames = Number(resultsPath ?? 240);
  if (!Number.isInteger(frames) || frames < 1 || frames > 480) throw new Error('frames must be1..480');
  const tilt = process.argv.includes('--tilt'), lift = process.argv.includes('--lift'), cases = [];
  if (tilt && lift) throw new Error('Choose one motion profile');
  const linearVelocity = { x: 0, y: lift ? .15 : 0, z: 0 };
  for (let frame = 0; frame < frames; frame++) {
    const angular = { x: 0, y: 0, z: tilt && frame >= 120 && frame < 180 ? .4 : 0 };
    advanceVesselPose(scene.vessel, { linearVelocity, angularVelocity: angular }, scene.fixedStep);
    const parameters = Array.from(packLiquidMotionParameters({ vessel: scene.vessel, dt: scene.fixedStep,
      gravity: { x: 0, y: -9.81, z: 0 }, radius: scene.radius, tolerance: scene.tolerance,
      authoredAngularPath: Math.abs(angular.z) * scene.fixedStep }));
    const name = `${tilt ? 'tilt' : lift ? 'lift' : 'static'}-glass-${frame}`;
    cases.push({ name, observeOnly: true, parameters, limits: [scene.count, scene.density.maxWork, 0, 0],
      positions: Array.from(scene.positions), velocities: Array.from(scene.velocities), vesselState: Array.from(scene.initialVessel),
      density: { ...scene.density, bucketCount: 4096 }, expected: [], ...(frame ? { previousName: cases.at(-1).name } : {}) });
    // Pose feedback is f32 in the browser; match that provenance, not an ideal
    // f64 authored path whose previous quaternion differs from GPU publication.
    scene.vessel.pose = { position: Object.fromEntries(['x','y','z'].map((k,i) => [k,parameters[20+i]])),
      orientation: Object.fromEntries(['x','y','z','w'].map((k,i) => [k,parameters[24+i]])) };
  }
  await writeFile(path, JSON.stringify(cases));
  console.log(`Authored ${frames} GPU-resident ${scene.count}-particle frames; independent invariants required`);
} else if (mode === 'validate') {
  const fixtures = JSON.parse(await readFile(path, 'utf8')), results = JSON.parse(await readFile(resultsPath, 'utf8'));
  const continuity = validateGlassSequence(fixtures, results, scene.count);
  let minClearance = Infinity, maxSpeed = 0, movement = 0;
  for (let i = 0; i < fixtures.length; i++) {
    const c = fixtures[i], r = results[i], n = scene.count, a = r.actual;
    const body = structuredClone(scene.vessel);
    body.pose = { position: Object.fromEntries(['x','y','z'].map((k,kid) => [k,r.vesselActual[kid]])),
      orientation: Object.fromEntries(['x','y','z','w'].map((k,kid) => [k,r.vesselActual[4+kid]])) };
    for (let p = 0; p < n; p++) {
      const point = { x: a[p*4], y: a[p*4+1], z: a[p*4+2] };
      const clearance = vesselSignedDistance(body, point) - scene.radius;
      if (!Number.isFinite(clearance)) throw new Error(`${c.name}: invalid glass clearance`);
      minClearance = Math.min(minClearance, clearance);
      if (clearance < -2e-6) throw new Error(`${c.name} particle${p}: penetrates glass ${clearance}m`);
      maxSpeed = Math.max(maxSpeed, Math.hypot(...a.slice(n*4+p*4,n*4+p*4+3)));
      movement = Math.max(movement, Math.hypot(...[0,1,2].map(k => a[p*4+k]-scene.positions[p*4+k])));
    }
  }
  const summary = { ...continuity, frames: fixtures.length, particles: scene.count, rejected: 0, minClearance, maxSpeed, movement,
    clock: results.at(-1).vesselActual[8]+results.at(-1).vesselActual[9], fluidQualityAccepted: false };
  console.log(JSON.stringify(summary));
} else throw new Error('Usage: glass-fluid-sequence create <fixture> [frames] [--tilt|--lift] | validate <fixture> <results>');
