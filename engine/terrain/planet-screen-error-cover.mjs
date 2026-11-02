import { createPlanetScreenErrorPlan } from './planet-screen-error.mjs';
import { createPlanetMeshCover } from './planet-mesh-cover.mjs';

/** Preparation-only primary-view candidate. The source provider must own the
 * same immutable generation as relief. No shadow/physics/ray admission follows
 * from a projected positional-error bound, and failed planning cooks nothing.
 */
export function createPlanetScreenErrorCover({ source, relief, views, pixelError = .75, cells = 16,
  maxLeaves = 512, maxLevel = 30, maxPayloadBytes = 64 * 1024 * 1024 } = {}) {
  const selected = createPlanetScreenErrorPlan({ source, views, pixelError, cells, maxLeaves, maxLevel });
  const refine = selected.plan.cells.map(({ face, level, x, y }) => ({ face, level, x, y }));
  const cover = createPlanetMeshCover({ generation: selected.generation, radius: selected.radius, relief,
    refine, cells, maxLeaves, maxLevel, maxPayloadBytes });
  if (JSON.stringify(cover.plan) !== JSON.stringify(selected.plan)) throw Error('Screen-error cook topology changed');
  return Object.freeze({ ...cover, screenError: selected,
    gpuAdmitted: false, visibilityCertified: false, normalsCertified: false,
    scope: 'View-specific primary projected positional geometry only; not universal world/ray/physics authority' });
}
