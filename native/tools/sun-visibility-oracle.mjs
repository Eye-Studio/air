// Test oracle: execute the browser's actual host visibility implementation.
import fs from 'node:fs';
import vm from 'node:vm';
const c = vm.createContext({ window: {} });
for (const file of ['engine/collisions.js', 'engine/visibility.js']) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), c);
}
const clamp01 = value => Math.max(0, Math.min(1, value));
const math = {
  dot3: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
  clamp01,
  smoothstepJS: (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); },
};
const output = JSON.parse(fs.readFileSync(0, 'utf8')).map(fixture => {
  const visibility = c.window.EngineVisibility.createVisibility({
    world: { gravityBody: fixture.body, SUN_ANGULAR_RADIUS: fixture.angularRadius, MAX_SPHERES: 32 },
    scene: { sceneObjects: fixture.boxes, spheres: fixture.spheres },
    math,
    intersectBoxJS: c.window.EngineCollisions.intersectBoxJS,
    intersectSphereJS: () => { throw Error('Unexpected local-light query'); },
  });
  return visibility.sunVisibilityFromCameraJS(fixture.position, fixture.direction)
    * visibility.sunVisibilityFromSceneJS(fixture.position, fixture.direction);
});
process.stdout.write(JSON.stringify(output));
