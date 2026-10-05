/** Independent numerical fixture for a complete frozen CSR, not a fluid solver. */
export function boundaryEnergyCsrReference(graph, physical, options = {}) {
  const { positions, offsets, neighbors, countF, countB, support } = graph;
  const n = countF + countB;
  if (![countF, countB].every(v => Number.isInteger(v) && v >= 0) || n > 65536
    || !(positions instanceof Float64Array) || positions.length !== n * 4
    || !(offsets instanceof Uint32Array) || offsets.length !== n + 1
    || !(neighbors instanceof Uint32Array) || offsets[0] !== 0 || offsets[n] !== neighbors.length)
    throw new TypeError('boundary energy CSR fixture layout');
  if (!positions.every((v, i) => Number.isFinite(v) && (i % 4 === 3 || Math.abs(v) <= 4096)))
    throw new RangeError('boundary energy fixture positions');
  for (let i = 0; i < n; i++) {
    if (offsets[i] > offsets[i + 1]) throw new RangeError('boundary energy fixture row');
  }
  const names = ['spacing', 'epsilon', 'gammaFV', 'gammaFB', 'gammaBV', 'gammaBF'];
  const values = names.map(name => {
    const raw = physical[name];
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0)
      throw new RangeError('boundary energy fixture scalars');
    const value = Math.fround(raw);
    if (!Number.isFinite(value)) throw new RangeError('boundary energy fixture scalars');
    return value;
  });
  const [spacing, epsilon, gFV, gFB, gBV, gBF] = values;
  if (!(spacing > 0) || !(epsilon > 0) || support !== 3 * spacing)
    throw new RangeError('boundary energy fixture support');
  const area = Math.PI * spacing * spacing / 4;
  const restVolume = spacing ** 3;
  const ratios = new Float64Array(n).fill(1);
  for (const [key, count, offset] of [['volumesF', countF, 0], ['volumesB', countB, countF]]) {
    const input = options[key];
    if (input === undefined) continue;
    if (!(input instanceof Float32Array || input instanceof Float64Array) || input.length !== count)
      throw new TypeError('boundary energy fixture volumes');
    for (let i = 0; i < count; i++) {
      if (!Number.isFinite(input[i]) || input[i] < 2 ** -126
        || !Number.isFinite(input[i] / restVolume))
        throw new RangeError('boundary energy fixture positive normal volumes');
      ratios[offset + i] = input[i] / restVolume;
    }
  }
  const kernelVolume = 8 / (27 * Math.PI);
  const gradientAreaVolume = 2 * spacing / 81;
  const vapor = new Float64Array(n), other = new Float64Array(n);
  const weightVapor = new Float64Array(n), weightOther = new Float64Array(n);
  const forces = new Float64Array(n * 4);
  const distance = (i, j) => Math.hypot(positions[i * 4] - positions[j * 4],
    positions[i * 4 + 1] - positions[j * 4 + 1], positions[i * 4 + 2] - positions[j * 4 + 2]);
  for (let i = 0; i < n; i++) {
    const start = offsets[i], end = offsets[i + 1];
    if (start > end || end > neighbors.length) throw new RangeError('boundary energy fixture row');
    let sumF = 0, sumB = 0, previous = -1, self = false;
    for (let edge = start; edge < end; edge++) {
      const j = neighbors[edge];
      if (j >= n || j <= previous) throw new RangeError('boundary energy fixture neighbor order');
      previous = j;
      self ||= j === i;
      if (j !== i) {
        let lo = offsets[j], hi = offsets[j + 1];
        while (lo < hi) {
          const middle = Math.floor((lo + hi) / 2);
          if (neighbors[middle] < i) lo = middle + 1; else hi = middle;
        }
        if (lo === offsets[j + 1] || neighbors[lo] !== i)
          throw new RangeError('boundary energy fixture missing reverse edge');
      }
      const q = distance(i, j) / support;
      if (q >= 1) continue;
      const shape = q < 0.5 ? 1 - 6 * q * q + 6 * q ** 3 : 2 * (1 - q) ** 3;
      const term = kernelVolume * shape * ratios[j];
      if (j < countF) sumF += term; else sumB += term;
    }
    if (!self) throw new RangeError('boundary energy fixture missing self');
    vapor[i] = 1 - sumF - sumB;
    other[i] = i < countF ? sumB : sumF;
    const c = Math.max(vapor[i], 0);
    weightVapor[i] = c / Math.hypot(c, epsilon);
    weightOther[i] = other[i] / Math.hypot(other[i], epsilon);
  }
  let energy = 0;
  for (let i = 0; i < n; i++) {
    const cv = Math.max(vapor[i], 0), co = Math.max(other[i], 0);
    energy += area * ratios[i] * ((i < countF ? gFV : gBV) * cv * cv / (Math.hypot(cv, epsilon) + epsilon)
      + (i < countF ? gFB : gBF) * co * co / (Math.hypot(co, epsilon) + epsilon));
    for (let edge = offsets[i]; edge < offsets[i + 1]; edge++) {
      const j = neighbors[edge];
      if (j <= i) continue;
      const r = distance(i, j), q = r / support;
      if (r === 0 || q >= 1) continue;
      const pair = j < countF ? gFV * (weightVapor[i] + weightVapor[j])
        : i >= countF ? gBV * (weightVapor[i] + weightVapor[j])
          : gFV * weightVapor[i] + gBV * weightVapor[j] - gFB * weightOther[i] - gBF * weightOther[j];
      const derivative = q < 0.5 ? -12 * q + 18 * q * q : -6 * (1 - q) ** 2;
      const factor = gradientAreaVolume * pair * derivative * ratios[i] * ratios[j];
      for (let k = 0; k < 3; k++) {
        const force = factor * ((positions[i * 4 + k] - positions[j * 4 + k]) / r);
        forces[i * 4 + k] += force;
        forces[j * 4 + k] -= force;
      }
    }
  }
  const reactionF = [0, 0, 0], reactionB = [0, 0, 0], torque = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const reaction = i < countF ? reactionF : reactionB;
    const x = positions[i * 4], y = positions[i * 4 + 1], z = positions[i * 4 + 2];
    const fx = forces[i * 4], fy = forces[i * 4 + 1], fz = forces[i * 4 + 2];
    for (let k = 0; k < 3; k++) reaction[k] += forces[i * 4 + k];
    torque[0] += y * fz - z * fy;
    torque[1] += z * fx - x * fz;
    torque[2] += x * fy - y * fx;
  }
  if (![energy, ...reactionF, ...reactionB, ...torque].every(Number.isFinite)
    || !forces.every(Number.isFinite) || !vapor.every(Number.isFinite) || !other.every(Number.isFinite))
    throw new RangeError('boundary energy fixture result');
  return { energy, forces, vapor, other, weightVapor, weightOther, reactionF, reactionB,
    netForce: reactionF.map((v, k) => v + reactionB[k]), torque };
}
