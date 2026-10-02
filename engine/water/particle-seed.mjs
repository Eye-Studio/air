import { createGlassVessel, fromVesselLocal } from './vessel.mjs';

/** Deterministic initial rest lattice, not a liquid dynamics/rendering solver.
 * fillDepth is measured above the inner bottom in vessel-local meters.
 * Each particle represents a spacing^3 cell of liquid, not a visible sphere.
 */
export function seedVesselLiquid({ vessel, spacing, radius = spacing * 0.45,
  fillDepth, restDensity = 1000, origin = { x: 0, y: 0, z: 0 },
  maxParticles = 8192, maxCandidates = 1_000_000 } = {}) {
  for (const [name, value] of Object.entries({ spacing, radius, restDensity })) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive and finite`);
  }
  for (const [name, value] of Object.entries({ maxParticles, maxCandidates })) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) {
      throw new RangeError(`${name} exceeds seeding budget range`);
    }
  }
  // Do not silently replace a missing authored pose with constructor defaults.
  fromVesselLocal(vessel, { x: 0, y: 0, z: 0 }, origin);
  const shape = createGlassVessel({ innerRadius: vessel?.innerRadius,
    wallThickness: vessel?.outerRadius - vessel?.innerRadius,
    height: vessel?.height, bottomThickness: vessel?.bottomThickness,
    position: vessel?.pose?.position, orientation: vessel?.pose?.orientation });
  if (radius > spacing / 2 || radius >= shape.innerRadius) {
    throw new RangeError('particle radius must fit the cavity and nonoverlapping lattice');
  }
  if (!Number.isFinite(fillDepth) || fillDepth < 0
    || fillDepth > shape.height - shape.bottomThickness) {
    throw new RangeError('fillDepth must lie inside the open vessel cavity');
  }
  const particleVolumeM3 = spacing ** 3;
  const particleMass = restDensity * particleVolumeM3;
  if (!Number.isFinite(particleMass) || particleMass <= 0 || particleVolumeM3 <= 0) {
    throw new RangeError('particle mass/volume exceeds numerical range');
  }
  // Validate the transform even for an empty fill.
  const anchor = fromVesselLocal(shape, { x: 0, y: 0, z: 0 }, origin);
  const coordinateScale = Math.max(Math.abs(anchor.x), Math.abs(anchor.y), Math.abs(anchor.z),
    shape.bottomThickness + fillDepth, shape.outerRadius);
  if (coordinateScale * Number.EPSILON > Math.min(spacing, radius) * 1e-6) {
    throw new RangeError('initial lattice needs a finer local frame to represent particle spacing');
  }
  const radialLimit = shape.innerRadius - radius;
  const extent = Math.floor(radialLimit / spacing);
  const layers = fillDepth < 2 * radius ? 0 : Math.floor((fillDepth - 2 * radius) / spacing) + 1;
  const candidates = (2 * extent + 1) ** 2 * layers;
  if (!Number.isSafeInteger(extent) || !Number.isSafeInteger(layers)
    || !Number.isSafeInteger(candidates) || candidates > maxCandidates) {
    throw new RangeError('initial lattice exceeds candidate budget');
  }
  const points = [];
  for (let iy = 0; iy < layers; iy++) {
    const y = shape.bottomThickness + radius + iy * spacing;
    for (let iz = -extent; iz <= extent; iz++) {
      for (let ix = -extent; ix <= extent; ix++) {
        const x = ix * spacing, z = iz * spacing;
        if (Math.hypot(x, z) > radialLimit) continue;
        if (points.length / 3 >= maxParticles) throw new RangeError('initial liquid exceeds particle budget');
        const p = fromVesselLocal(shape, { x, y, z }, origin);
        points.push(p.x, p.y, p.z);
      }
    }
  }
  const particleCount = points.length / 3;
  const representedVolumeM3 = particleCount * particleVolumeM3;
  const totalMass = particleCount * particleMass;
  if (![representedVolumeM3, totalMass].every(Number.isFinite)) throw new RangeError('population mass/volume overflow');
  return { positions: new Float64Array(points), velocities: new Float64Array(points.length),
    origin: { ...origin }, particleCount, spacing, radius, restDensity,
    particleVolumeM3, particleMass, representedVolumeM3, totalMass,
    requestedFillVolumeM3: Math.PI * shape.innerRadius ** 2 * fillDepth,
    candidatesExamined: candidates };
}
