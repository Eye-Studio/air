import { createGlassVessel } from '../water/vessel.mjs';
import { seedVesselLiquid } from '../water/particle-seed.mjs';
import { packLiquidMotionParameters } from '../water/motion-packet.mjs';
import { packLiquidVesselState } from '../water/vessel-gpu-state.mjs';
import { createLiquidSurfaceSpec } from '../water/surface-field.mjs';

/** Authored small-volume scene data, shared by hosts; not a second fluid solver. */
export function createGlassLiquidScene({ origin = { x: 0, y: 0, z: 0 }, floorY = -.01, surfaceTension = false } = {}) {
  if (typeof surfaceTension !== 'boolean') throw new TypeError('surfaceTension must be boolean');
  if (!origin || !['x', 'y', 'z'].every(k => Number.isFinite(origin[k]))) throw new TypeError('glass scene needs finite world origin');
  const worldOrigin = Object.freeze({ ...origin });
  // Work locally from the start: adding millimeters to an astronomical origin
  // before rebasing would already lose those details in the CPU representation.
  const vessel = createGlassVessel();
  const seed = seedVesselLiquid({ vessel, spacing: .008, fillDepth: .06 });
  const positions = new Float32Array(seed.particleCount * 4), velocities = new Float32Array(positions.length);
  for (let i = 0; i < seed.particleCount; i++) positions.set([...seed.positions.slice(i * 3, i * 3 + 3), 1], i * 4);
  const initialMotion = packLiquidMotionParameters({ vessel, dt: 0, gravity: { x: 0, y: -9.81, z: 0 }, radius: seed.radius, tolerance: 1e-5, authoredAngularPath: 0, floorY });
  const surface = createLiquidSurfaceSpec({ min: [-.12, -.04, -.12], step: [.008, .008, .008], dimensions: [31, 31, 31], support: .016, particleVolume: seed.particleVolumeM3 });
  return {
    id: 'glass-liquid', coordinateSpace: 'solver-local', origin: worldOrigin,
    vessel, initialMotion, initialVessel: packLiquidVesselState(initialMotion), floorY: initialMotion[11],
    positions, velocities, count: seed.particleCount, surface,
    dimensions: Object.freeze([vessel.innerRadius, vessel.outerRadius, vessel.height, vessel.bottomThickness]),
    density: Object.freeze({ h: .016, mass: seed.particleMass, restDensity: seed.restDensity, epsilon: 1e-6, maxVisits: 4096, iterations: 4, maxWork: 8192 }),
    // Experimental conservative energy coefficients; contact-angle calibration remains open.
    mixedBoundary: Object.freeze({spacing:.008,epsilon:.05,gammaFV:.072,gammaFB:.031,gammaBV:.092,gammaBF:.047,
      floorCapacity:16384,maxEdges:8000000,maxVisits:2000000}),
    // Explicit conservative energy coupling remains opt-in until pour/volume acceptance.
    capillarity: surfaceTension ? Object.freeze({ spacing: .008, mass: seed.particleMass,
      sigma: .072, epsilon: .05, maxVisits: 512 }) : null,
    radius: seed.radius, tolerance: 1e-5, fixedStep: 1 / 120,
    // Opt-in fixed-pitch spill-domain growth; host must pass this into the runtime.
    surfaceRuntime: Object.freeze({ fitSurfaceDomain: true, growDomain: true, nodeCapacity: 1048576 }),
    camera: Object.freeze({ position: Object.freeze([.18, .16, .22]), target: Object.freeze([0, .05, 0]) }),
  };
}
