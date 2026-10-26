import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRocketMissionSpec, ROCKET_MESH_PIVOT, ROCKET_SIMULATION_STEP} from '../engine/game/rocket-mission-spec.mjs';
import {rocketContactCloud} from '../engine/physics/rocket-pad-contacts.mjs';
import {createRocketContactWorld, ROCKET_PAD_HALF_EXTENT_M} from '../engine/physics/rocket-contact-world.mjs';

function assertFiniteTree(value, path = 'fixture') {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new RangeError(`${path} must be finite`);
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) assertFiniteTree(child, `${path}.${key}`);
  }
}

/** Actual browser-WASM Jolt reference, in pad-local authored source-pivot coordinates. */
export async function buildRocketContactFixture() {
  const packet = JSON.parse(await readFile(new URL('../assets/models/rocket/flight-mesh.json', import.meta.url), 'utf8'));
  const mesh = packet.meshes[0];
  if (packet.triangleCount !== 9040 || mesh.indices.length !== 9040 * 3) {
    throw new Error('Rocket fixture requires the actual 9040-triangle source mesh');
  }
  const cloud = rocketContactCloud(mesh, ROCKET_MESH_PIVOT);
  if (cloud.length <= 1000) throw new Error('Rocket fixture requires the full source contact cloud');
  // Only the shared authored mass is needed; the unit frame does not enter pad-local cases.
  const {contact: {mass_kg: mass}} = createRocketMissionSpec({
    body: {radius: 1, g: 1, center: {x: 0, y: 0, z: 0}},
    anchor: {x: 0, y: 25, z: 0}, right: {x: 1, y: 0, z: 0}, up: {x: 0, y: 1, z: 0},
  });
  const angle = 25 * Math.PI / 180;
  const tilt = [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
  const tiltedMinY = Math.min(...cloud.map(([x, y]) => Math.sin(angle) * x + Math.cos(angle) * y));
  const reach = Math.max(...cloud.map(p => Math.hypot(...p)));
  const makeCase = (name, position, velocity, rotation = [0, 0, 0, 1], mass_kg = mass) => ({
    name, dt: ROCKET_SIMULATION_STEP, position, rotation, velocity, mass_kg,
  });
  const cases = [
    makeCase('source-hull-rest', [0, 22.5, 0], [0, 0, 0]),
    makeCase('source-hull-downward', [0, 22.5, 0], [0, -1, 0]),
    makeCase('high-speed-downward-ccd', [0, 60, 0], [0, -10000, 0]),
    makeCase('up-lift', [0, 22.5, 0], [0, 10, 0]),
    makeCase('far-outside-pad-miss', [ROCKET_PAD_HALF_EXTENT_M + reach + 100, 22.5, 0], [0, -1, 0]),
    makeCase('tilted-25deg-source-bottom', [0, -tiltedMinY, 0], [0, -1, 0], tilt),
    makeCase('changed-mass-100000', [0, 22.5, 0], [0, -1, 0], [0, 0, 0, 1], 100000),
  ];
  assertFiniteTree({cloud, cases});
  const {default: initJolt} = await import('jolt-physics');
  const Jolt = await initJolt();
  for (const entry of cases) {
    const world = createRocketContactWorld({
      Jolt, parts: [cloud], massKg: mass, initialPosition: entry.position,
      initialRotation: entry.rotation, floorY: 0, controlledAttitude: true,
    });
    try {
      const state = world.step({
        dt: entry.dt, position: entry.position, rotation: entry.rotation,
        velocity: entry.velocity, angularVelocity: [0, 0, 0], massKg: entry.mass_kg,
      });
      if (typeof state.touching !== 'boolean') throw new TypeError('Rocket touching must be boolean');
      entry.expected = {position: [...state.position], velocity: [...state.velocity], touching: state.touching};
      assertFiniteTree(entry);
    } finally {
      world.dispose();
    }
  }
  const fixture = {schema_version: 1, parts: [cloud], cases};
  assertFiniteTree(fixture);
  return fixture;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.stdout.write(`${JSON.stringify(await buildRocketContactFixture())}\n`);
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  }
}
