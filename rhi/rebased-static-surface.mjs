import { createRebasedStaticMeshQuery } from '../engine/render/rebased-static-mesh-query.mjs';
import { createRigidPrimaryPass } from './rigid-primary-pass.mjs';
import { createStaticMeshQueryPass } from './static-mesh-query-pass.mjs';
import { createStaticMeshDomain } from '../engine/render/static-mesh-domain.mjs';

/** Atomic raster/query upload of one local geometry snapshot. No scene policy,
 * physics publication, planetary-clear inference or implicit queue submission. */
export async function createRebasedStaticSurface(device, { geometry, materials, triangleSource,
  maxRays = 4096, maxNodeVisits = 2048, maxBatches = 256, maxDraws = 64,
  planetMaterial = false, rayPlaneDepth = false } = {}) {
  if (typeof planetMaterial !== 'boolean' || typeof rayPlaneDepth !== 'boolean')
    throw TypeError('Explicit static surface raster capabilities required');
  if (rayPlaneDepth && !planetMaterial) throw Error('Ray-plane depth requires planetary primary');
  // The adapter owns all prepared arrays before compilation can yield control.
  const prepared = createRebasedStaticMeshQuery(geometry);
  const domain = createStaticMeshDomain(prepared.meshes, prepared.frame.axes);
  if (!Array.isArray(materials) || materials.length !== prepared.meshes.length
    || Array.from(materials).some(m => !m?.colorView || !m?.sampler)) throw TypeError('One borrowed material per mesh required');
  const borrowed = materials.map(m => ({ colorView: m.colorView, sampler: m.sampler }));
  if (!Number.isSafeInteger(maxDraws) || maxDraws < prepared.meshes.length || maxDraws > 256)
    throw RangeError('Complete surface draw budget required');
  let raster, query, pending = null, closed = false, disposal = null, started = false;
  const alive = () => { if (closed) throw Error('Static surface disposed'); };
  const retireOwners = async () => {
    const results = await Promise.allSettled([
      Promise.resolve().then(() => raster?.dispose()),
      Promise.resolve().then(() => query?.dispose())
    ]);
    const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
    if (errors.length) throw new AggregateError(errors, 'Static surface owner retirement failed');
  };
  const cleanup = async () => {
    // Raster's legacy owner destroys immediately; fence BOTH uploaded paths first.
    await device.queue.onSubmittedWorkDone();
    await retireOwners();
  };
  let watchingLoss = false;
  const cleanupOnLoss = () => {
    if (!watchingLoss && device.lost) {
      watchingLoss = true;
      // After device loss, independently attempt both owners. The explicit
      // disposal call already reports its error; never leak a rejected watcher.
      device.lost.then(retireOwners).catch(() => {});
    }
  };
  const handles = [];
  try {
    query = await createStaticMeshQueryPass(device, { packet: prepared.packet, triangleSource, maxRays, maxNodeVisits, maxBatches });
    raster = await createRigidPrimaryPass(device, { maxDraws, planetMaterial, rayPlaneDepth });
    for (const [i, mesh] of prepared.meshes.entries()) handles.push(raster.upload(mesh, borrowed[i].colorView, borrowed[i].sampler));
  } catch (error) {
    try { await cleanup(); } catch (cleanupError) {
      cleanupOnLoss(); throw new AggregateError([error, cleanupError], 'Static surface preparation and rollback failed', { cause: error });
    }
    throw error;
  }
  const use = encoder => {
    alive(); if (!started) throw Error('Begin static surface frame first');
    if (!encoder || pending && pending !== encoder) throw Error('Static surface encoder mismatch');
    pending = encoder;
  };
  return Object.freeze({
    frame: prepared.frame,
    domain,
    meshCount: handles.length,
    beginFrame() {
      alive(); if (pending) throw Error('Submit or discard static surface encoder');
      raster.beginFrame(); query.beginFrame(); started = true;
    },
    encodeRaster(encoder, meshIndex, options) {
      if (!Number.isSafeInteger(meshIndex) || meshIndex < 0 || meshIndex >= handles.length) throw RangeError('Static surface mesh index');
      use(encoder); raster.encode(encoder, handles[meshIndex], options);
    },
    encodeQueries(encoder, options) { use(encoder); query.encode(encoder, options); },
    afterSubmit(encoder) {
      alive(); if (!pending || pending !== encoder) throw Error('Static surface submit encoder mismatch');
      query.afterSubmit(encoder); pending = null; started = false;
    },
    discard(encoder) {
      alive(); if (!pending || pending !== encoder) throw Error('Static surface discard encoder mismatch');
      query.discard(encoder); pending = null; started = false;
    },
    dispose() {
      if (pending) return Promise.reject(Error('Submit or discard static surface before disposal'));
      closed = true;
      if (!disposal) disposal = cleanup().catch(error => { disposal = null; cleanupOnLoss(); throw error; });
      return disposal;
    }
  });
}
