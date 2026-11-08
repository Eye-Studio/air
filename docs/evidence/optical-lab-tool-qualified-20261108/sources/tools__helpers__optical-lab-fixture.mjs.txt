import { buildLabScenePacket } from '../../native/tools/export-lab-scene.mjs';

/** Canonical authored Lab, not a camera/light substitute. `authored` stays in
 * its original local coordinates; scene/bindings are fresh mutable QA packets.
 * Origin subtraction happens in binary64 before the final Float32 stores. */
export function buildOpticalLabFixture(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
      || Reflect.ownKeys(options).some(k => !['origin', 'sceneSeed'].includes(k))) throw TypeError('Invalid Lab fixture options');
  const { origin = [0, 0, 0], sceneSeed = 42 } = options;
  if (!Array.isArray(origin) || origin.length !== 3
      || ![0, 1, 2].every(i => Object.hasOwn(origin, i) && Number.isFinite(origin[i]))) throw TypeError('Dense finite Lab origin required');
  const offset = origin.slice(), authored = buildLabScenePacket({ sceneSeed });
  const spheres = authored.geometry.spheres, boxes = authored.geometry.boxes, lines = authored.line_lights;
  if (spheres.length > 32 || boxes.length > 32 || lines.length > 8) throw RangeError('Lab fixture exceeds primitive capacities');
  const bindings = new Map([[1, new Float32Array(32 * 16)], [6, new Float32Array(32 * 24)], [12, new Float32Array(8 * 12)]]);
  const scene = { sphereCount: spheres.length, boxCount: boxes.length, lineLightCount: lines.length, motionValid: true };
  for (const [key, length] of [['centers', 96], ['prevCenters', 96], ['radii', 32], ['emissions', 32], ['colors', 96], ['refls', 32], ['roughs', 32],
    ['boxCenters', 96], ['boxAxes', 288], ['boxHalves', 96], ['boxColors', 96], ['boxMaterials', 96],
    ['lineLightP0', 24], ['lineLightP1', 24], ['lineLightMeta', 16], ['lineLightColors', 24]]) scene[key] = new Float32Array(length);
  const relative = p => p.map((v, c) => v - offset[c]);
  for (const [i, s] of spheres.entries()) {
    const center = relative(s.center), record = [
      ...center, s.radius, ...s.color, s.reflectivity, s.roughness, s.emission, 0, 0, ...center, 1,
    ];
    bindings.get(1).set(record, i * 16);
    scene.centers.set(center, i * 3); scene.prevCenters.set(center, i * 3); scene.radii[i] = s.radius; scene.emissions[i] = s.emission;
    scene.colors.set(s.color, i * 3); scene.refls[i] = s.reflectivity; scene.roughs[i] = s.roughness;
  }
  for (const [i, b] of boxes.entries()) {
    const center = relative(b.center);
    bindings.get(6).set([...center, b.half[0], ...b.axis_x, b.half[1], ...b.axis_y, b.half[2],
      ...b.axis_z, b.reflectivity, ...b.color, b.roughness, b.material_type, 0, 0, 0], i * 24);
    scene.boxCenters.set(center, i * 3); scene.boxAxes.set([...b.axis_x, ...b.axis_y, ...b.axis_z], i * 9);
    scene.boxHalves.set(b.half, i * 3); scene.boxColors.set(b.color, i * 3);
    // Serializer already encoded emitted boxes as negative reflectivity.
    scene.boxMaterials.set([b.reflectivity, b.roughness, b.material_type], i * 3);
  }
  for (const [i, l] of lines.entries()) {
    const a = relative(l.p0), b = relative(l.p1);
    bindings.get(12).set([...a, l.radius, ...b, l.emission, ...l.color, 0], i * 12);
    scene.lineLightP0.set(a, i * 3); scene.lineLightP1.set(b, i * 3);
    scene.lineLightMeta.set([l.radius, l.emission], i * 2); scene.lineLightColors.set(l.color, i * 3);
  }
  for (const data of bindings.values()) if (!data.every(Number.isFinite)) throw RangeError('Lab origin/primitive conversion overflows F32');
  return { authored, scene, bindings };
}
