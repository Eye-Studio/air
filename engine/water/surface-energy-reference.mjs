const CUBIC = 8 / Math.PI;

export function packSurfaceEnergyParameters(count, { spacing, mass, sigma, epsilon = 0.05, maxVisits = 512 } = {}) {
  if (!Number.isInteger(count) || count < 0 || count > 512 || !Number.isInteger(maxVisits)
    || maxVisits < 1 || maxVisits > 512) throw new RangeError('surface energy work capacity');
  const values = [spacing, mass, sigma, epsilon];
  if (values.some(v => typeof v !== 'number' || !Number.isFinite(v))) throw new TypeError('surface energy scalars');
  const [s,m,g,e] = values.map(Math.fround);
  if (![s,m,g,e].every(Number.isFinite) || s <= 0 || m <= 0 || g < 0 || e <= 0)
    throw new RangeError('surface energy scalar range');
  const words = new Uint32Array(12);
  words.set([count,maxVisits,0,0]);
  new Float32Array(words.buffer).set([s,m,g,e],4);
  return words;
}

/** Single fluid-vapor phase of Probst/Teschner eq.8-12, explicit force oracle only. */
export function surfaceEnergyReference(positions, options) {
  if (!(positions instanceof Float32Array || positions instanceof Float64Array) || positions.length % 4
    || !positions.every(Number.isFinite) || positions.some((v,i) => i % 4 !== 3 && Math.abs(v) > 4096))
    throw new TypeError('surface energy local particles');
  const count = positions.length / 4, words = packSurfaceEnergyParameters(count, options);
  if (count > words[1]) throw new RangeError('surface energy neighbor budget');
  const [spacing,mass,sigma,epsilon] = new Float32Array(words.buffer).slice(4,8);
  const support = 3*spacing, volume = spacing**3, area = Math.PI*spacing**2/4;
  const coefficient = CUBIC / support**3;
  const contribution = new Float64Array(count), weight = new Float64Array(count);
  const force = new Float64Array(count*4);
  const difference = (i,j) => [0,1,2].map(k => positions[i*4+k]-positions[j*4+k]);
  const shape = q => q < 0.5 ? 1-6*q*q+6*q**3 : 2*(1-q)**3;
  for (let i = 0; i < count; i++) {
    let numberDensity = 0;
    for (let j = 0; j < count; j++) {
      const q = Math.hypot(...difference(i,j))/support;
      if (q < 1) numberDensity += volume*coefficient*shape(q);
    }
    contribution[i] = 1-numberDensity;
    const c = Math.max(contribution[i],0);
    weight[i] = c/Math.hypot(c,epsilon);
  }
  let energy = 0;
  for (let i = 0; i < count; i++) {
    const c = Math.max(contribution[i],0);
    // Rationalized eq.9 avoids cancellation when contribution approaches zero.
    energy += sigma*area*c*c/(Math.hypot(c,epsilon)+epsilon);
    for (let j = i+1; j < count; j++) {
      const d = difference(i,j), r = Math.hypot(...d), q = r/support;
      if (q === 0 || q >= 1) continue;
      const derivative = q < 0.5 ? -12*q+18*q*q : -6*(1-q)**2;
      const scale = sigma*area*volume*(weight[i]+weight[j])*coefficient*derivative/(support*r);
      for (let k = 0; k < 3; k++) {
        const value = scale*d[k];
        force[i*4+k] += value;
        force[j*4+k] -= value;
      }
    }
  }
  const acceleration = Float64Array.from(force, value => value/mass);
  const netForce = [0,1,2].map(k => Array.from({length:count},(_,i) => force[i*4+k]).reduce((a,b) => a+b,0));
  const torque = [0,0,0];
  for (let i = 0; i < count; i++) {
    const [x,y,z] = positions.slice(i*4,i*4+3), [fx,fy,fz] = force.slice(i*4,i*4+3);
    torque[0] += y*fz-z*fy; torque[1] += z*fx-x*fz; torque[2] += x*fy-y*fx;
  }
  if (![energy,...contribution,...weight,...force,...acceleration,...netForce,...torque].every(Number.isFinite))
    throw new RangeError('surface energy finite result');
  return { contribution, weight, force, acceleration, energy, netForce, torque };
}
