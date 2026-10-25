import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../../engine/ring.js', import.meta.url), 'utf8'), context);
const api = context.window.EngineRing;
const cases = [];
for (const center of [{x:0,y:-6371000,z:0}, {x:1e12,y:-1e12,z:3e11}]) {
  for (const radius of [0.2, 0.36, 1.4]) {
    const ring = api.createOrbitalRing({center, radius:6371000, mass:1});
    cases.push({center, radius, position:api.spawnInside(ring, radius)});
  }
}
process.stdout.write(JSON.stringify(cases));
