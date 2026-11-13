import { controlledParentFixture, controlledParentShader, checkControlledParentRoots,
  CONTROLLED_ROOT_STRIDE } from './parent-local-controlled-roots.mjs';
import { buildCachedParentLocalTrace } from '../shaders/webgpu/parent-local-cached-grid.mjs';

export { controlledParentFixture, checkControlledParentRoots, CONTROLLED_ROOT_STRIDE };
export function cachedParentRootsShader(canonical, selector, count) {
  return controlledParentShader(canonical, selector, count, {
    buildTrace: (source, range) => buildCachedParentLocalTrace(source, range, { actorPlateau: true }),
  });
}
