import { actorPlateauRootsFixture, actorPlateauRootsShader, checkActorPlateauRoots,
  ACTOR_PLATEAU_ROOT_STRIDE } from './actor-plateau-roots.mjs';
import { buildParentLocalTrace } from '../shaders/webgpu/parent-local-trace.mjs';

export { actorPlateauRootsFixture, checkActorPlateauRoots, ACTOR_PLATEAU_ROOT_STRIDE };

export function parentLocalRootsShader(canonical, selector, count, { referenceStepLimit = 1024 } = {}) {
  return actorPlateauRootsShader(canonical, selector, count, {
    buildTrace: (source, range) => buildParentLocalTrace(source, range, { actorPlateau: true }),
    referenceStepLimit,
  });
}
