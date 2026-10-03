import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { advanceVesselPose, vesselSignedDistance } from '../../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../../engine/water/motion-packet.mjs';
import { validateGlassSequence } from './glass-sequence-contract.mjs';
import { validateGlassFloorContacts } from './glass-floor-contract.mjs';
import { packSurfaceEnergyParameters } from '../../engine/water/surface-energy-reference.mjs';

const ZERO = Object.freeze({ x: 0, y: 0, z: 0 });
/** Mutually exclusive authored motion profiles for the GPU sequence generator. */
export const GLASS_FLUID_PROFILES = Object.freeze(['static', 'tilt', 'lift', 'pour']);

/**
 * Pure profile selection from boolean intents. At most one motion profile.
 * Prefer this over argv/source regex in tests.
 */
export function selectGlassFluidProfile({ tilt = false, lift = false, pour = false } = {}) {
  const selected = [['tilt', tilt], ['lift', lift], ['pour', pour]].filter(([, on]) => on).map(([name]) => name);
  if (selected.length > 1) throw new Error('Choose one motion profile');
  return selected[0] ?? 'static';
}

/**
 * Exact per-frame vessel intent for an authored profile.
 *
 * pour trajectory (dt = 1/120):
 *   frames [0, 60):  settle — zero linear/angular
 *   frames [60, 300): rotate ωz = 1.2 rad/s for 240 steps (Δθ = 2.4 rad) while
 *                     lifting vy = 0.15 m/s concurrently (Δy = +0.30 m) so the
 *                     inverted open rim / bottom stay above the visual floor
 *   frames [300, 480): hold — zero motion at the poured pose
 */
export function glassFluidMotionIntent(profile, frame) {
  if (!GLASS_FLUID_PROFILES.includes(profile)) throw new Error(`unknown profile ${profile}`);
  if (!Number.isInteger(frame) || frame < 0) throw new RangeError('frame must be a nonnegative integer');
  if (profile === 'tilt') {
    return { linearVelocity: { ...ZERO }, angularVelocity: { x: 0, y: 0, z: frame >= 120 && frame < 180 ? .4 : 0 } };
  }
  if (profile === 'lift') {
    return { linearVelocity: { x: 0, y: .15, z: 0 }, angularVelocity: { ...ZERO } };
  }
  if (profile === 'pour') {
    const pouring = frame >= 60 && frame < 300;
    return {
      linearVelocity: { x: 0, y: pouring ? .15 : 0, z: 0 },
      angularVelocity: { x: 0, y: 0, z: pouring ? 1.2 : 0 },
    };
  }
  return { linearVelocity: { ...ZERO }, angularVelocity: { ...ZERO } };
}

/** Build observeOnly GPU fixture cases with browser-matching f32 pose feedback. */
export function buildGlassFluidSequence({ frames = 240, profile = 'static', scene = createGlassLiquidScene(), surfaceEnergy = false } = {}) {
  if (!Number.isInteger(frames) || frames < 1 || frames > 480) throw new Error('frames must be1..480');
  if (!GLASS_FLUID_PROFILES.includes(profile)) throw new Error(`unknown profile ${profile}`);
  if (typeof surfaceEnergy !== 'boolean') throw new TypeError('surfaceEnergy must be boolean');
  const energyWords = surfaceEnergy ? [...packSurfaceEnergyParameters(scene.count, {
    spacing: Math.cbrt(scene.density.mass/scene.density.restDensity), mass: scene.density.mass, sigma: .0728,
  })] : null;
  const cases = [];
  for (let frame = 0; frame < frames; frame++) {
    const intent = glassFluidMotionIntent(profile, frame);
    const q = scene.vessel.pose.orientation;
    const committedPreviousQuaternion = new Float32Array([q.x, q.y, q.z, q.w]);
    advanceVesselPose(scene.vessel, intent, scene.fixedStep);
    const parameters = Array.from(packLiquidMotionParameters({
      vessel: scene.vessel, dt: scene.fixedStep,
      gravity: { x: 0, y: -9.81, z: 0 }, radius: scene.radius, tolerance: scene.tolerance,
      authoredAngularPath: Math.abs(intent.angularVelocity.z) * scene.fixedStep,
      committedPreviousQuaternion, floorY: scene.floorY,
    }));
    cases.push({
      name: `${profile}-glass-${frame}`, observeOnly: true, parameters,
      limits: [scene.count, scene.density.maxWork, 0, 0],
      positions: Array.from(scene.positions), velocities: Array.from(scene.velocities),
      vesselState: Array.from(scene.initialVessel),
      density: { ...scene.density, bucketCount: 4096 }, expected: [],
      ...(energyWords ? {surfaceEnergyWords:[...energyWords]} : {}),
      ...(frame ? { previousName: cases.at(-1).name } : {}),
    });
    // Pose feedback is f32 in the browser; match that provenance, not an ideal
    // f64 authored path whose previous quaternion differs from GPU publication.
    scene.vessel.pose = {
      position: Object.fromEntries(['x', 'y', 'z'].map((k, i) => [k, parameters[20 + i]])),
      orientation: Object.fromEntries(['x', 'y', 'z', 'w'].map((k, i) => [k, parameters[24 + i]])),
    };
  }
  return { cases, scene, profile };
}

async function runCli(argv) {
  const [mode] = argv.slice(2);
  if (mode === 'create') {
    const flags = {
      tilt: argv.includes('--tilt'),
      lift: argv.includes('--lift'),
      pour: argv.includes('--pour'),
    };
    const profile = selectGlassFluidProfile(flags);
    const positionals = argv.slice(2).filter((arg) => !arg.startsWith('--'));
    const fixturePath = positionals[1];
    if (!fixturePath) {
      throw new Error('Usage: glass-fluid-sequence create <fixture> [frames] [--tilt|--lift|--pour] | validate <fixture> <results>');
    }
    const frames = positionals[2] === undefined
      ? (profile === 'pour' ? 480 : 240)
      : Number(positionals[2]);
    const { cases, scene } = buildGlassFluidSequence({ frames, profile, surfaceEnergy: argv.includes('--surface-energy') });
    await writeFile(fixturePath, JSON.stringify(cases));
    console.log(`Authored ${frames} GPU-resident ${scene.count}-particle frames; independent invariants required`);
    return;
  }
  if (mode === 'validate') {
    const fixturePath = argv[3], resultsPath = argv[4];
    if (!fixturePath || !resultsPath) {
      throw new Error('Usage: glass-fluid-sequence create <fixture> [frames] [--tilt|--lift|--pour] | validate <fixture> <results>');
    }
    const scene = createGlassLiquidScene();
    const fixtures = JSON.parse(await readFile(fixturePath, 'utf8'));
    const results = JSON.parse(await readFile(resultsPath, 'utf8'));
    const continuity = validateGlassSequence(fixtures, results, scene.count);
    for (let i=0;i<fixtures.length;i++) {
      if (!fixtures[i].surfaceEnergyWords) continue;
      const expected=[0,scene.count,scene.count**2,scene.count], actual=results[i].surfaceStatus;
      if (!Array.isArray(actual) || actual.length!==4 || actual.some((v,k) => v!==expected[k]))
        throw new Error(`${fixtures[i].name}: surface energy execution incomplete`);
    }
    let minClearance = Infinity, minFloorClearance = Infinity, maxSpeed = 0, movement = 0;
    for (let i = 0; i < fixtures.length; i++) {
      const c = fixtures[i], r = results[i], n = scene.count, a = r.actual;
      const floor = validateGlassFloorContacts(c.parameters, a, n, c.name);
      if (floor?.minClearance !== null && floor?.minClearance !== undefined) {
        minFloorClearance = Math.min(minFloorClearance, floor.minClearance);
      }
      const body = structuredClone(scene.vessel);
      body.pose = {
        position: Object.fromEntries(['x', 'y', 'z'].map((k, kid) => [k, r.vesselActual[kid]])),
        orientation: Object.fromEntries(['x', 'y', 'z', 'w'].map((k, kid) => [k, r.vesselActual[4 + kid]])),
      };
      for (let p = 0; p < n; p++) {
        const point = { x: a[p * 4], y: a[p * 4 + 1], z: a[p * 4 + 2] };
        const clearance = vesselSignedDistance(body, point) - scene.radius;
        if (!Number.isFinite(clearance)) throw new Error(`${c.name}: invalid glass clearance`);
        minClearance = Math.min(minClearance, clearance);
        if (clearance < -2e-6) throw new Error(`${c.name} particle${p}: penetrates glass ${clearance}m`);
        maxSpeed = Math.max(maxSpeed, Math.hypot(...a.slice(n * 4 + p * 4, n * 4 + p * 4 + 3)));
        movement = Math.max(movement, Math.hypot(...[0, 1, 2].map((k) => a[p * 4 + k] - scene.positions[p * 4 + k])));
      }
    }
    const summary = {
      ...continuity, frames: fixtures.length, particles: scene.count, rejected: 0, minClearance, maxSpeed, movement,
      minFloorClearance: Number.isFinite(minFloorClearance) ? minFloorClearance : null,
      clock: results.at(-1).vesselActual[8] + results.at(-1).vesselActual[9], fluidQualityAccepted: false,
    };
    console.log(JSON.stringify(summary));
    return;
  }
  throw new Error('Usage: glass-fluid-sequence create <fixture> [frames] [--tilt|--lift|--pour] | validate <fixture> <results>');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) await runCli(process.argv);
