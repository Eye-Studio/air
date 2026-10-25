import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { assertOrbitalRenderDimensions } from '../../tools/orbital-render-dimensions.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
await assertOrbitalRenderDimensions(root);
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../../engine/ring.js', import.meta.url), 'utf8'), context);
const api = context.window.EngineRing;
const body = { center: { x: 0, y: 0, z: 0 }, radius: 1000000, mass: 1 };
const ring = api.createOrbitalRing(body);
const playerRadius = 0.36;
const spawn = api.spawnInside(ring, playerRadius);
const theta = Math.atan2(spawn.z, spawn.x);
const centerline = api.centerlinePoint(ring, spawn);
const inset = Math.hypot(spawn.x - centerline.x, spawn.y - centerline.y, spawn.z - centerline.z);
const values = {
  ALTITUDE: api.ORBITAL_RING_ALTITUDE,
  TUBE_RADIUS: api.TUBE_RADIUS,
  SPAWN_ARC: theta * ring.majorRadius,
  SPAWN_PAD: ring.tubeRadius - playerRadius - inset,
};
if (Object.values(values).some(value => !Number.isFinite(value) || value <= 0)) {
  throw new Error('Invalid shared orbital spawn/dimension contract');
}
const float = value => Number.isInteger(value) ? `${value}.0` : String(value);
const output = process.argv[2];
if (!output) throw new Error('Expected generated Rust contract output path');
writeFileSync(output, '// Generated from EngineRing and checked against renderer/Jolt dimensions.\n'
  + Object.entries(values).map(([key, value]) => `pub const ${key}: f64 = ${float(value)};`).join('\n') + '\n');
