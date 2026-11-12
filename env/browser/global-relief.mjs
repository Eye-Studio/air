import { loadGlobalRelief, createPlanetReliefStream as createSharedStream,
  createPlanetCameraRelief } from '../../engine/terrain/planet-relief-stream.mjs';
import { prepareReliefMigration } from '../../engine/terrain/relief-migration.mjs';
import { createReliefViewRayQuery } from '../../engine/terrain/relief-view-query.mjs';
import { createReliefTerrainPatch } from '../../engine/terrain/relief-terrain-patch.mjs';
import { createSurfaceInterestSampler } from '../../engine/terrain/surface-interest-sampler.mjs';

export { loadGlobalRelief, createPlanetCameraRelief, createReliefTerrainPatch };

export function createPlanetReliefStream(options) {
  return createSharedStream({ ...options, createTerrainStream: options.createTerrainStream
    ?? (request => options.apis.EngineBrowserTerrainStream.create(request)) });
}

if (typeof window !== 'undefined') window.EngineGlobalRelief = Object.freeze({
  load: loadGlobalRelief, createStream: createPlanetReliefStream,
  createTerrainPatch: createReliefTerrainPatch,
  createCameraStream: createPlanetCameraRelief, prepareMigration: prepareReliefMigration,
  createViewRayQuery: createReliefViewRayQuery, createViewInterestSampler: createSurfaceInterestSampler });
