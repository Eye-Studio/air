import { createLiquidFluidGpu } from './liquid-fluid-gpu.mjs';
import { createLiquidSurfaceGpu } from './liquid-surface-gpu.mjs';
import { packLiquidSurfaceParameters } from '../engine/water/surface-field.mjs';

/** Queue-ordered fluid -> coherent render field/pose, with no particle readback. */
export async function createGlassLiquidRuntime(device, scene, sources, options = {}) {
  if (!sources?.root || !sources?.surface) throw new TypeError('glass runtime requires root and surface WGSL');
  const fitDomain = options.fitSurfaceDomain ?? true;
  packLiquidSurfaceParameters(scene.surface, scene.count, { withVessel: true, fitDomain });
  if (scene.coordinateSpace !== 'solver-local' || !scene.dimensions || scene.dimensions.length !== 4) throw new TypeError('glass runtime needs authored local scene data');
  if (!scene.origin || !['x', 'y', 'z'].every(k => Number.isFinite(scene.origin[k]))) throw new TypeError('glass runtime needs finite world origin');
  const origin = Object.freeze({ ...scene.origin }), dimensions = Object.freeze(Array.from(scene.dimensions, Math.fround));
  if (dimensions.some(n => !Number.isFinite(n) || n <= 0) || dimensions[1] <= dimensions[0] || dimensions[3] >= dimensions[2]) throw new RangeError('glass runtime needs valid f32 vessel dimensions');
  if (!(scene.initialMotion instanceof Float32Array) || dimensions.some((n, k) => scene.initialMotion[k + 4] !== n)) throw new RangeError('initial collision/render vessel dimensions differ');
  const density = Object.freeze({ ...scene.density });
  const fluid = await createLiquidFluidGpu(device, sources, { ...options, capacity: Math.max(1, scene.count), bucketCount: options.bucketCount ?? 4096 });
  let surface;
  try {
    surface = await createLiquidSurfaceGpu(device, sources.surface, scene.surface, { ...options, fitDomain });
    fluid.upload(scene.positions, scene.velocities, scene.initialVessel, scene.count);
    const initial = surface.reconstruct(fluid.positions, fluid.count, fluid.vessel);
    let dead = false, disposal = null;
    const renderData = Object.freeze({ field: initial.field, status: initial.status, origin, dimensions, coordinateSpace: 'solver-local',
      // Renderer MUST take pose/clock from field header4..6, not current fluid.vessel.
      poseHeaderVec4: 4 });
    return Object.freeze({
      initialized: initial.completion,
      get renderData() { if (dead) throw new Error('glass runtime disposed'); return renderData; },
      submitFrame(packets) {
        if (dead) throw new Error('glass runtime disposed');
        if (!Array.isArray(packets) || packets.some(p => !(p instanceof Float32Array) || p.length !== 28 || dimensions.some((n, k) => p[k + 4] !== n))) throw new RangeError('frame collision/render vessel dimensions differ');
        const simulation = fluid.stepFrame(packets, density);
        const reconstructed = surface.reconstruct(simulation.positions, simulation.count, simulation.vessel);
        return Object.freeze({ simulation, render: reconstructed, renderData });
      },
      dispose() {
        dead = true;
        if (!disposal) disposal = Promise.all([surface.dispose(), fluid.dispose()]).then(() => undefined).catch(error => { disposal = null; throw error; });
        return disposal;
      },
    });
  } catch (error) {
    await Promise.allSettled([surface?.dispose(), fluid.dispose()]);
    throw error;
  }
}
