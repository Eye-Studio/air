/**
 * Opt-in Web raster LOD upload scheduler.
 * Gates by scene/layer/RHI identity, cancels on teardown, never microtask-spins
 * after reject or missing RHI, and only chains a follow-up after a successful
 * commit that left meshUploadDirty (selection supersession).
 */

/**
 * @param {object} options
 * @param {() => boolean} options.isClosed
 * @param {() => object|null|undefined} options.getLayer
 * @param {() => object|null|undefined} options.getRhi
 * @param {(error: unknown) => void} [options.onError]
 */
export function createCharacterLodUploadOwner({
  isClosed,
  getLayer,
  getRhi,
  onError = null,
} = {}) {
  if (typeof isClosed !== 'function') throw new TypeError('isClosed required');
  if (typeof getLayer !== 'function') throw new TypeError('getLayer required');
  if (typeof getRhi !== 'function') throw new TypeError('getRhi required');

  let inflight = null;
  let epoch = 0;
  /** @type {string|null} Same-upload reject latch; cleared on success, cancel, or level change. */
  let rejectedKey = null;
  let lastOutcome = 'idle';

  function uploadKey(lodLevel) {
    return lodLevel === 'medium' || lodLevel === 'distant' ? lodLevel : 'full';
  }

  function identityAlive(ownerLayer, ownerRhi, ownerEpoch) {
    return !isClosed()
      && epoch === ownerEpoch
      && getLayer() === ownerLayer
      && getRhi() === ownerRhi
      && typeof ownerRhi?.uploadCharacterMesh === 'function';
  }

  function cancel() {
    epoch += 1;
    rejectedKey = null;
    lastOutcome = 'cancelled';
    // Inflight promise settles as stale; do not await here.
  }

  /**
   * @returns {boolean} true when a new upload promise was started
   */
  function schedule() {
    if (isClosed()) return false;
    if (inflight) return false;

    const layer = getLayer();
    const rhi = getRhi();
    if (!layer?.rasterLodEnabled) return false;
    if (!layer.getRasterLodStatus?.()?.meshUploadDirty) return false;
    if (typeof rhi?.uploadCharacterMesh !== 'function') return false;

    const upload = layer.meshUpload;
    if (!upload) return false;
    const lod = uploadKey(upload.lodLevel);
    // No immediate retry of the rejected same upload (same LOD key).
    // Cleared when selection advances to another level, on success, or cancel.
    if (rejectedKey === lod) return false;

    const ownerLayer = layer;
    const ownerRhi = rhi;
    const ownerEpoch = epoch;
    const uploadedLod = lod;

    let chainSupersession = false;
    inflight = (async () => {
      try {
        if (!identityAlive(ownerLayer, ownerRhi, ownerEpoch)) {
          lastOutcome = 'stale';
          return lastOutcome;
        }
        await ownerRhi.uploadCharacterMesh(upload);
        if (!identityAlive(ownerLayer, ownerRhi, ownerEpoch)) {
          lastOutcome = 'stale';
          return lastOutcome;
        }
        ownerLayer.markRasterLodUploaded?.(uploadedLod);
        rejectedKey = null;
        lastOutcome = 'ok';
        chainSupersession = identityAlive(ownerLayer, ownerRhi, ownerEpoch)
          && !!ownerLayer.getRasterLodStatus?.()?.meshUploadDirty;
        return lastOutcome;
      } catch (error) {
        rejectedKey = uploadedLod;
        lastOutcome = 'rejected';
        if (typeof onError === 'function') onError(error);
        return lastOutcome;
      } finally {
        inflight = null;
        // Only successful supersession may chain; never reject/stale/teardown.
        if (chainSupersession) schedule();
      }
    })();

    return true;
  }

  /** Test/helper: allow a later schedule of a previously rejected key. */
  function clearRejection() {
    rejectedKey = null;
  }

  return {
    schedule,
    cancel,
    clearRejection,
    get pending() {
      return inflight;
    },
    get epoch() {
      return epoch;
    },
    get rejectedKey() {
      return rejectedKey;
    },
    get lastOutcome() {
      return lastOutcome;
    },
  };
}
