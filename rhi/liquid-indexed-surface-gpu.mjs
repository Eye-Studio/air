import { createIndexedGeometricGpu } from './liquid-indexed-geometric-gpu.mjs';
import { createGeometricPublicationGpu } from './liquid-geometric-publication-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { createLiquidIsoGpu } from './liquid-iso-gpu.mjs';

/** Two ordered queue submissions, no intermediate readback or CPU status rewriting. */
export async function createIndexedSurfaceGpu(device, { indexedSource, publicationSource,
  spec, geometry, isoCertification, maxParticles = 8192, bucketCount = 4096 } = {}, options = {}) {
  const copyArray = value => Array.isArray(value) ? value.slice() : value;
  spec = { ...spec, dimensions:copyArray(spec?.dimensions), min:copyArray(spec?.min), step:copyArray(spec?.step) };
  isoCertification = isoCertification ? {
    sources:{...isoCertification.sources},
    config:{...isoCertification.config,
      dimensions:copyArray(isoCertification.config?.dimensions),
      glassDimensions:copyArray(isoCertification.config?.glassDimensions)},
  } : null;
  const certifiedParticleCount = isoCertification?.config?.particleCount;
  const canonical = createLiquidGeometricSpec({influenceM:spec?.influenceM,
    particleVolumeM3:spec?.particleVolumeM3,maxVisits:geometry?.maxVisits});
  if (geometry && (geometry.influenceM !== canonical.influenceM || geometry.radiusM !== canonical.radiusM)) {
    throw new RangeError('indexed reconstruction/publication metrics disagree');
  }
  const publication = await createGeometricPublicationGpu(device,publicationSource,
    {...spec,sourceKind:'indexed'},options);
  let reconstruction, certification;
  try {
    reconstruction = await createIndexedGeometricGpu(device,indexedSource,{
      queryCount:publication.nodeCount,maxParticles,geometry:canonical,bucketCount,
    },options);
    if (isoCertification) {
      const config = isoCertification.config;
      if (JSON.stringify(config?.dimensions) !== JSON.stringify(spec.dimensions)
        || Math.fround(config?.particleVolumeM3) !== Math.fround(spec.particleVolumeM3)) {
        throw new RangeError('iso certification/publication metrics disagree');
      }
      certification = await createLiquidIsoGpu(device, isoCertification.sources, config, options);
    }
  } catch (error) {
    await Promise.allSettled([reconstruction?.dispose(), certification?.dispose(), publication.dispose()]);
    throw error;
  }
  let dead = false;
  const all = promises => Promise.allSettled(promises).then(results => {
    const rejected = results.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
  });
  return Object.freeze({
    get field() { return certification ? certification.field : publication.field; },
    get status() { return publication.status; },
    nodeCount:publication.nodeCount,sourceKind:'indexed',
    get isoState() { return certification?.state ?? null; },
    update({particles,vessel,particleCount}) {
      if (dead) throw new Error('indexed surface disposed');
      if (certification && particleCount !== certifiedParticleCount) {
        throw new RangeError('iso mass target must match the authored particle count');
      }
      const usage = options.bufferUsage?.STORAGE ?? globalThis.GPUBufferUsage?.STORAGE ?? 128;
      if (particles === publication.field || particles === publication.status
        || !vessel || !Number.isInteger(vessel.size) || vessel.size < 48 || !(vessel.usage & usage)
        || vessel === particles || vessel === publication.field || vessel === publication.status) {
        throw new RangeError('indexed surface needs an external committed vessel');
      }
      const produced = reconstruction.reconstruct({queries:publication.queries,particles,particleCount});
      const published = publication.publish({nodes:produced.nodes,sourceStatus:produced.status,vessel,particleCount});
      const certified = certification?.certify(published.field);
      const completion = all([produced.completion,published.completion,certified?.completion]); completion.catch(() => {});
      return Object.freeze({...published,field:certified?.field ?? published.field,isoState:certified?.state ?? null,completion});
    },
    dispose() { dead = true; return all([reconstruction.dispose(),publication.dispose(),certification?.dispose()]); },
  });
}
