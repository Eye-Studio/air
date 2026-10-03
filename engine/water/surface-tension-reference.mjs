const POLY6 = 315 / (64 * Math.PI);

export function packSurfaceTensionParameters(count, { h, mass, sigma, normalThreshold = 0, maxVisits = 512 } = {}) {
  if (!Number.isInteger(count) || count < 0 || count > 512 || !Number.isInteger(maxVisits)
    || maxVisits < 1 || maxVisits > 512) throw new RangeError('surface tension work capacity');
  if ([h,mass,sigma,normalThreshold].some(n => typeof n !== 'number' || !Number.isFinite(n))) throw new TypeError('surface tension scalars');
  const values = [h,mass,sigma,normalThreshold].map(Math.fround);
  if (values.some(n => !Number.isFinite(n)) || values[0] <= 0 || values[1] <= 0 || values[2] < 0 || values[3] < 0) throw new RangeError('surface tension scalar range');
  const words = new Uint32Array(8);
  words.set([count,maxVisits,0,0]);
  new Float32Array(words.buffer).set(values,4);
  return words;
}

/** Independent all-pairs color-field CSF oracle; SI units, not a runtime solver. */
export function surfaceTensionReference(positions, options) {
  if (!(positions instanceof Float32Array) || positions.length % 4 || !positions.every(Number.isFinite)
    || positions.some((n,i) => i % 4 !== 3 && Math.abs(n) > 4096)) throw new TypeError('surface tension local particles');
  const count = positions.length / 4, words = packSurfaceTensionParameters(count, options);
  const [h,mass,sigma,normalThreshold] = new Float32Array(words.buffer).slice(4);
  if (count > words[1]) throw new RangeError('surface tension neighbor budget');
  const density = new Float64Array(count), gradient = new Float64Array(count*3);
  const laplacian = new Float64Array(count), acceleration = new Float64Array(count*4);
  const h2 = h*h, coefficient = POLY6 / h**9;
  const delta = (i,j) => [0,1,2].map(k => positions[i*4+k] - positions[j*4+k]);
  for (let i = 0; i < count; i++) for (let j = 0; j < count; j++) {
    const d = delta(i,j), r2 = d.reduce((n,v) => n+v*v,0);
    if (r2 < h2) density[i] += mass * coefficient * (h2-r2)**3;
  }
  for (let i = 0; i < count; i++) {
    if (!(density[i] > 0) || !Number.isFinite(density[i])) throw new RangeError('surface tension density');
    for (let j = 0; j < count; j++) {
      const d = delta(i,j), r2 = d.reduce((n,v) => n+v*v,0);
      if (r2 >= h2) continue;
      const volume = mass/density[j], a = h2-r2;
      for (let k = 0; k < 3; k++) gradient[i*3+k] -= volume * 6 * coefficient * a*a * d[k];
      laplacian[i] -= volume * 6 * coefficient * a * (3*h2-7*r2);
    }
    const normal = Array.from(gradient.slice(i*3,i*3+3)), norm = Math.hypot(...normal);
    if (sigma !== 0 && norm > normalThreshold) {
      for (let k = 0; k < 3; k++) acceleration[i*4+k] = -sigma * laplacian[i] * normal[k] / (norm*density[i]);
    }
  }
  if (![...density,...gradient,...laplacian,...acceleration].every(Number.isFinite)) throw new RangeError('surface tension finite result');
  const netForce = [0,1,2].map(k => mass * Array.from({ length: count }, (_,i) => acceleration[i*4+k]).reduce((a,b) => a+b,0));
  return { density, gradient, laplacian, acceleration, netForce };
}
