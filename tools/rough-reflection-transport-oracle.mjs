// Independent CPU comparison against GPU full-rate prepared records/final leaves.
export function compareRoughReflectionTransport(fixture, reference, candidate) {
  const { width, height, layouts, tileSize: [tw, th] } = fixture;
  const stride = layouts.SpecularCompactPixel.stride / 4;
  const offset = (type, field) => layouts[type].members.find(m => m.name === field).offset / 4;
  const baseAt = offset('SpecularCompactPixel', 'base');
  const hitAt = baseAt + offset('SpecularStageBase', 'primaryHit');
  const leafAt = offset('SpecularCompactPixel', 'leaf') + offset('SpecularContinuationLeaf', 'color');
  let words = 0, followers = 0, characterFollowers = 0, sphereFollowers = 0, maxError = 0, maxApproximation = 0;
  if (reference.length !== fixture.frames.length || candidate.length !== fixture.frames.length) throw Error('Frame count mismatch');
  for (let frame = 0; frame < reference.length; frame++) {
    const ref = reference[frame], actual = candidate[frame];
    if (ref.records.length !== width * height * stride || ref.output.length !== width * height * 4
      || actual.output.length !== ref.output.length) throw Error('Output extent mismatch');
    const records = Array.from({ length: width * height }, (_, i) => {
      const at = i * stride;
      const read = (type, field, base = 0) => ref.records[at + base + offset(type, field)];
      const hit = {};
      for (const field of ['t', 'roughness', 'reflectivity', 'isCharacter', 'sphereId', 'isGravityBody', 'isRing', 'isWater', 'emission']) {
        hit[field] = read('Hit', field, hitAt);
      }
      const n = at + hitAt + offset('Hit', 'normal');
      hit.normal = [...ref.records.slice(n, n + 3)];
      return { ...hit, isSpecular: read('SpecularCompactPixel', 'isSpecular'),
        applyReflection: read('SpecularStageBase', 'applyReflection', baseAt),
        useShaded: read('SpecularStageBase', 'useShaded', baseAt),
        mix: read('SpecularStageBase', 'mixFactor', baseAt) * .9 * read('SpecularStageBase', 'reflectionFade', baseAt),
        baseColor: [...ref.records.slice(at + baseAt + offset('SpecularStageBase', 'baseColor'), at + baseAt + offset('SpecularStageBase', 'baseColor') + 3)],
        color: [...ref.records.slice(at + leafAt, at + leafAt + 3)] };
    });
    const eligible = r => r.isSpecular > .5 && r.applyReflection > .5
      && (r.isCharacter > .5 || r.sphereId >= 0) && (r.isCharacter < .5 || r.reflectivity <= .035)
      && r.isRing < .5 && r.isWater < .5 && r.emission === 0 && r.t > 0 && r.t < 1e12
      && r.roughness >= .65 && r.roughness <= 1
      && Math.abs(r.normal.reduce((s, v) => s + v * v, 0) - 1) <= .01;
    const compatible = (a, b) => a.isCharacter === b.isCharacter && a.sphereId === b.sphereId
      && a.isGravityBody === b.isGravityBody && Math.abs(a.reflectivity - b.reflectivity) <= .002
      && Math.abs(a.roughness - b.roughness) <= .03 && Math.abs(a.t - b.t) <= Math.max(.002, a.t * .005)
      && a.normal.reduce((s, v, k) => s + v * b.normal[k], 0) >= .999;
    for (let ty = 0; ty < height; ty += th) for (let tx = 0; tx < width; tx += tw) {
      const w = Math.min(tw, width - tx), h = Math.min(th, height - ty);
      const global = (x, y) => (ty + y) * width + tx + x;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = global(x, y), own = records[i], qx = x - x % 2, qy = y - y % 2;
        const leader = global(qx, qy), base = records[leader];
        let shared = eligible(own) && w >= 4 && h >= 4 && qx + 3 < w && qy + 3 < h;
        if (shared) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const other = records[global(qx + dx, qy + dy)];
          shared &&= eligible(other) && base.useShaded === other.useShaded && compatible(base, other);
        }
        const expected = [...ref.output.slice(i * 4, i * 4 + 4)];
        if (shared && leader !== i) {
          followers++;
          if (own.isCharacter > .5) characterFollowers++; else sphereFollowers++;
          const fx = (x - qx) / 2, fy = (y - qy) / 2, sum = [0, 0, 0]; let total = 0;
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
            const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
            const px = qx + dx * 2, py = qy + dy * 2;
            if (!weight || px >= w || py >= h) continue;
            const tap = records[global(px, py)];
            if (!eligible(tap) || tap.useShaded !== own.useShaded || !compatible(own, tap)
              || !tap.color.every(v => Math.abs(v) < 1e20)) continue;
            tap.color.forEach((v, k) => { sum[k] += weight * v; }); total += weight;
          }
          const reflected = total ? sum.map(v => v / total) : base.color;
          for (let k = 0; k < 3; k++) expected[k] = own.baseColor[k] * (1 - own.mix) + reflected[k] * own.mix;
        }
        for (let k = 0; k < 4; k++) {
          const value = actual.output[i * 4 + k], error = Math.abs(value - expected[k]);
          if (!Number.isFinite(value) || !Number.isFinite(expected[k]) || error > 3e-5 * Math.max(1, Math.abs(expected[k]))) {
            throw Error(`Transport mismatch frame${frame} pixel${i} channel${k}: ${value} expected ${expected[k]}`);
          }
          maxError = Math.max(maxError, error);
          maxApproximation = Math.max(maxApproximation, Math.abs(value - ref.output[i * 4 + k])); words++;
        }
      }
    }
  }
  if (!followers) throw Error('No reconstructed transport pixels exercised');
  if (!characterFollowers || !sphereFollowers) throw Error('Missing character or sphere reconstruction coverage');
  return { words, followers, characterFollowers, sphereFollowers, maxError, maxApproximation };
}
