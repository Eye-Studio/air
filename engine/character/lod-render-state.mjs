/**
 * Web raster-only astronaut LOD owner (policy → selected compact streams → draw packet).
 * Shadows/optical stay on explicit full-mesh fallback. No shared GPU layout change;
 * topology switches require the existing character-pass uploadMesh path.
 */
import { prepareBindSkinData, skinVertices } from './skinning.mjs';
import {
  OPTIONAL_LOD_LEVELS,
  PROVEN_LEVEL_STREAMS,
  STREAM_KEYS,
  fullOnlyReadiness,
  selectCharacterLod,
} from './lod-policy.mjs';
import { loadOptionalLodPackage } from './lod-package-loader.mjs';

export const RASTER_LOD_CONSUMER = 'raster';
export const FULL_FALLBACK_CONSUMERS = Object.freeze(['shadow', 'optical']);

export const FULL_LEVEL_COUNTS = Object.freeze({
  id: 'full',
  vertexCount: 65691,
  triangleCount: 94800,
  indexCount: 284400,
});

export const LEVEL_COUNTS = Object.freeze({
  full: FULL_LEVEL_COUNTS,
  medium: Object.freeze({
    id: 'medium',
    vertexCount: PROVEN_LEVEL_STREAMS.medium.vertexCount,
    triangleCount: PROVEN_LEVEL_STREAMS.medium.triangleCount,
    indexCount: PROVEN_LEVEL_STREAMS.medium.triangleCount * 3,
  }),
  distant: Object.freeze({
    id: 'distant',
    vertexCount: PROVEN_LEVEL_STREAMS.distant.vertexCount,
    triangleCount: PROVEN_LEVEL_STREAMS.distant.triangleCount,
    indexCount: PROVEN_LEVEL_STREAMS.distant.triangleCount * 3,
  }),
});

/** Same screen-height metric as legacy ray-lod estimate (projected character height px). */
export function estimateProjectedCharacterHeightPx({
  heightM,
  distM,
  fovDeg,
  renderHeight,
} = {}) {
  if (!Number.isFinite(heightM) || heightM < 0) throw new RangeError('heightM must be finite >= 0');
  if (!Number.isFinite(distM) || distM < 0) throw new RangeError('distM must be finite >= 0');
  if (!Number.isFinite(fovDeg) || fovDeg <= 0) throw new RangeError('fovDeg must be finite > 0');
  if (!Number.isFinite(renderHeight) || renderHeight <= 0) {
    throw new RangeError('renderHeight must be finite > 0');
  }
  const angular = heightM / Math.max(distM, 0.05);
  const pixels = angular / (2 * Math.tan((Math.max(1, fovDeg) * Math.PI) / 360)) * renderHeight;
  return Math.max(0, pixels);
}

function copyFloat32(u8) {
  const bytes = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function copyUint32(u8) {
  const bytes = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
  return new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

function makeAttr(array, itemSize, vertexCount) {
  return {
    array,
    itemSize,
    count: vertexCount,
    getComponent(index, component) {
      return array[index * itemSize + component];
    },
  };
}

/** Decode validated optional level bytes into typed streams. */
export function decodeLodLevelStreams(rawStreams, expected = null) {
  if (!rawStreams) throw new TypeError('level streams required');
  for (const key of STREAM_KEYS) {
    if (!rawStreams[key]) throw new TypeError(`missing stream ${key}`);
  }
  const position = copyFloat32(rawStreams.position);
  const normal = copyFloat32(rawStreams.normal);
  const uv = copyFloat32(rawStreams.uv);
  const skinIndex = copyFloat32(rawStreams.skinIndex);
  const skinWeight = copyFloat32(rawStreams.skinWeight);
  const indices = copyUint32(rawStreams.indices);
  if (position.length % 3 !== 0) throw new RangeError('position length');
  const vertexCount = position.length / 3;
  if (normal.length !== vertexCount * 3) throw new RangeError('normal count');
  if (uv.length !== vertexCount * 2) throw new RangeError('uv count');
  if (skinIndex.length !== vertexCount * 4) throw new RangeError('skinIndex count');
  if (skinWeight.length !== vertexCount * 4) throw new RangeError('skinWeight count');
  if (indices.length % 3 !== 0) throw new RangeError('indices not triangles');
  const triangleCount = indices.length / 3;
  if (expected) {
    if (expected.vertexCount != null && vertexCount !== expected.vertexCount) {
      throw new RangeError('vertexCount mismatch');
    }
    if (expected.triangleCount != null && triangleCount !== expected.triangleCount) {
      throw new RangeError('triangleCount mismatch');
    }
  }
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] >= vertexCount) throw new RangeError('index out of range');
  }
  return Object.freeze({
    vertexCount,
    triangleCount,
    indexCount: indices.length,
    position,
    normal,
    uv,
    skinIndex,
    skinWeight,
    indices,
  });
}

export function prepareLodBindSkinData(decoded, bindMatrixElements) {
  const geometry = {
    attributes: {
      position: makeAttr(decoded.position, 3, decoded.vertexCount),
      normal: makeAttr(decoded.normal, 3, decoded.vertexCount),
      uv: makeAttr(decoded.uv, 2, decoded.vertexCount),
      skinIndex: makeAttr(decoded.skinIndex, 4, decoded.vertexCount),
      skinWeight: makeAttr(decoded.skinWeight, 4, decoded.vertexCount),
    },
  };
  return prepareBindSkinData(geometry, bindMatrixElements);
}

/**
 * Validate live FBX/prepared mesh identity against sidecar source rig.
 * Counts + boneCount + bind matrices must agree; skeleton bytes stay FBX-owned.
 */
export function validateFbxRigIdentity(live, sidecarSource) {
  const issues = [];
  if (!live || !sidecarSource) return { ok: false, issues: Object.freeze(['identity-missing']) };
  if (live.boneCount !== 52 || sidecarSource.boneCount !== 52) issues.push('bone-count');
  if (live.vertexCount !== sidecarSource.vertexCount) issues.push('vertex-count');
  if (live.triangleCount !== sidecarSource.triangleCount) issues.push('triangle-count');
  if (sidecarSource.version !== 5) issues.push('source-version');
  const checkMat = (a, b, label) => {
    if (!Array.isArray(b) || b.length !== 16 || !a || a.length !== 16) {
      issues.push(label);
      return;
    }
    for (let i = 0; i < 16; i++) {
      if (!Number.isFinite(a[i]) || Math.abs(a[i] - b[i]) > 1e-5) {
        issues.push(label);
        return;
      }
    }
  };
  checkMat(live.bindMatrix, sidecarSource.bindMatrix, 'bind-matrix');
  checkMat(live.bindMatrixInverse, sidecarSource.bindMatrixInverse, 'bind-matrix-inverse');
  return { ok: issues.length === 0, issues: Object.freeze(issues) };
}

function emptyPose(vertexCount) {
  return {
    positions: new Float32Array(vertexCount * 3),
    normals: new Float32Array(vertexCount * 3),
    prevPositions: new Float32Array(vertexCount * 3),
  };
}

function freezePacket(packet) {
  return Object.freeze({
    ...packet,
    consumers: Object.freeze({ ...packet.consumers }),
  });
}

/**
 * Owner: selection + compact raster packets. Shadow/optical always full.
 */
export function createCharacterLodRenderState({
  full,
  bindMatrix,
  bindMatrixInverse,
  enabled = false,
} = {}) {
  if (!full?.skinData || !full.indices || !full.uvs) {
    throw new TypeError('full mesh streams required');
  }
  if (full.vertexCount !== full.skinData.vertexCount) {
    throw new RangeError('full vertexCount mismatch');
  }
  const fullCounts = {
    vertexCount: full.vertexCount,
    triangleCount: Math.floor(full.indices.length / 3),
    indexCount: full.indices.length,
  };

  let readiness = fullOnlyReadiness();
  let sidecar = null;
  let levels = Object.freeze({});
  let previousLevel = null;
  let selectedLevel = 'full';
  let uploadedLevel = 'full';
  let meshUploadDirty = false;
  let lastSelection = null;
  const levelRuntime = Object.create(null);

  function ensureLevelRuntime(id, decoded) {
    if (levelRuntime[id]) return levelRuntime[id];
    const skinData = prepareLodBindSkinData(decoded, bindMatrix);
    const pose = emptyPose(decoded.vertexCount);
    const runtime = {
      decoded,
      skinData,
      ...pose,
      uvs: decoded.uv,
      indices: decoded.indices,
    };
    levelRuntime[id] = runtime;
    return runtime;
  }

  function fullPacket(reason) {
    return freezePacket({
      level: 'full',
      desired: lastSelection?.desired ?? 'full',
      fallback: true,
      reason,
      skipDraw: false,
      vertexCount: fullCounts.vertexCount,
      triangleCount: fullCounts.triangleCount,
      indexCount: fullCounts.indexCount,
      positions: full.positions,
      normals: full.normals,
      prevPositions: full.prevPositions,
      uvs: full.uvs,
      indices: full.indices,
      consumers: {
        raster: 'full',
        shadow: 'full',
        optical: 'full',
      },
      uploadedLevel,
      meshUploadDirty,
    });
  }

  function selectedPacket(selection, runtime) {
    return freezePacket({
      level: selection.level,
      desired: selection.desired,
      fallback: selection.fallback,
      reason: selection.reason,
      skipDraw: false,
      vertexCount: runtime ? runtime.skinData.vertexCount : fullCounts.vertexCount,
      triangleCount: runtime
        ? Math.floor(runtime.indices.length / 3)
        : fullCounts.triangleCount,
      indexCount: runtime ? runtime.indices.length : fullCounts.indexCount,
      positions: runtime ? runtime.positions : full.positions,
      normals: runtime ? runtime.normals : full.normals,
      prevPositions: runtime ? runtime.prevPositions : full.prevPositions,
      uvs: runtime ? runtime.uvs : full.uvs,
      indices: runtime ? runtime.indices : full.indices,
      consumers: {
        raster: selection.level,
        shadow: 'full',
        optical: 'full',
      },
      uploadedLevel,
      meshUploadDirty,
    });
  }

  /** Safe no-draw when resident compact topology is missing or untrustworthy. */
  function skipPacket(reason, selection = lastSelection) {
    return freezePacket({
      level: uploadedLevel,
      desired: selection?.desired ?? selection?.level ?? 'full',
      fallback: true,
      reason,
      skipDraw: true,
      vertexCount: 0,
      triangleCount: 0,
      indexCount: 0,
      positions: full.positions,
      normals: full.normals,
      prevPositions: full.prevPositions,
      uvs: full.uvs,
      indices: full.indices,
      consumers: {
        raster: 'skip',
        shadow: 'full',
        optical: 'full',
      },
      uploadedLevel,
      meshUploadDirty,
    });
  }

  /**
   * Keep drawing the uploaded compact topology until replacement commits.
   * Never bind selected/full streams against a different resident index buffer.
   */
  function residentHoldPacket(selection = lastSelection) {
    const runtime = levelRuntime[uploadedLevel];
    if (uploadedLevel === 'full' || !runtime) {
      return skipPacket('awaiting-mesh-upload', selection);
    }
    return freezePacket({
      level: uploadedLevel,
      desired: selection?.desired ?? selection?.level ?? 'full',
      fallback: true,
      reason: 'holding-resident-until-upload',
      skipDraw: false,
      vertexCount: runtime.skinData.vertexCount,
      triangleCount: Math.floor(runtime.indices.length / 3),
      indexCount: runtime.indices.length,
      positions: runtime.positions,
      normals: runtime.normals,
      prevPositions: runtime.prevPositions,
      uvs: runtime.uvs,
      indices: runtime.indices,
      consumers: {
        raster: uploadedLevel,
        shadow: 'full',
        optical: 'full',
      },
      uploadedLevel,
      meshUploadDirty,
    });
  }

  return {
    get enabled() {
      return enabled === true;
    },
    get readiness() {
      return readiness;
    },
    get selectedLevel() {
      return selectedLevel;
    },
    get uploadedLevel() {
      return uploadedLevel;
    },
    get meshUploadDirty() {
      return meshUploadDirty;
    },
    get sidecar() {
      return sidecar;
    },
    /** Attach optional loader result after FBX rig identity validation. */
    attachPackage(packageResult, liveRig) {
      if (!enabled) {
        return { ok: false, issues: Object.freeze(['raster-lod-disabled']) };
      }
      if (!packageResult?.ok || !packageResult.sidecar) {
        readiness = fullOnlyReadiness();
        sidecar = null;
        levels = Object.freeze({});
        return { ok: false, issues: Object.freeze(packageResult?.issues ?? ['package-missing']) };
      }
      const identity = validateFbxRigIdentity(liveRig, packageResult.sidecar.source);
      if (!identity.ok) {
        readiness = fullOnlyReadiness();
        sidecar = null;
        levels = Object.freeze({});
        return identity;
      }
      const loaded = {};
      const nextReady = { full: true, medium: false, distant: false };
      for (const id of OPTIONAL_LOD_LEVELS) {
        const entry = packageResult.levels?.[id];
        if (!entry?.streams || entry.ok === false) continue;
        try {
          const expected = {
            vertexCount: packageResult.sidecar.levels?.[id]?.vertexCount
              ?? LEVEL_COUNTS[id].vertexCount,
            triangleCount: packageResult.sidecar.levels?.[id]?.achievedTriangles
              ?? LEVEL_COUNTS[id].triangleCount,
          };
          const decoded = decodeLodLevelStreams(entry.streams, expected);
          ensureLevelRuntime(id, decoded);
          loaded[id] = decoded;
          nextReady[id] = true;
        } catch (error) {
          loaded[id] = Object.freeze({ ok: false, issues: Object.freeze([String(error.message || error)]) });
        }
      }
      sidecar = packageResult.sidecar;
      levels = Object.freeze(loaded);
      readiness = Object.freeze(nextReady);
      return { ok: true, issues: Object.freeze([]), readiness };
    },
    select({ projectedPixelSize } = {}) {
      if (!enabled) {
        lastSelection = selectCharacterLod({
          projectedPixelSize: projectedPixelSize ?? 1e9,
          previousLevel: null,
          readiness: fullOnlyReadiness(),
        });
        selectedLevel = 'full';
        return fullPacket('disabled');
      }
      const selection = selectCharacterLod({
        projectedPixelSize,
        previousLevel,
        readiness,
      });
      lastSelection = selection;
      previousLevel = selection.level;
      selectedLevel = selection.level;
      if (selection.level === 'full') {
        if (uploadedLevel !== 'full') meshUploadDirty = true;
        return fullPacket(selection.reason);
      }
      const runtime = levelRuntime[selection.level];
      if (!runtime) {
        selectedLevel = 'full';
        if (uploadedLevel !== 'full') meshUploadDirty = true;
        return fullPacket('level-runtime-missing');
      }
      if (uploadedLevel !== selection.level) meshUploadDirty = true;
      return selectedPacket(selection, runtime);
    },
    /**
     * Skin the topology that will be drawn: matching selection, or the uploaded
     * resident compact level while a replacement upload is pending. Full mesh
     * skinning remains caller-owned. Skip only when resident data is missing.
     */
    skinSelected(selectionPacket, boneMatrices, matrixWorld) {
      if (!selectionPacket || !enabled) {
        return selectionPacket ?? fullPacket('full');
      }
      const desired = selectionPacket.desired ?? selectionPacket.level;

      // Matching resident: skin selected compact (full stays caller-owned).
      if (selectionPacket.level === uploadedLevel) {
        if (selectionPacket.level === 'full') return selectionPacket;
        const runtime = levelRuntime[selectionPacket.level];
        if (!runtime) return fullPacket('level-runtime-missing');
        skinVertices(
          runtime.skinData,
          boneMatrices,
          bindMatrixInverse,
          matrixWorld,
          runtime.positions,
          runtime.normals,
        );
        return selectedPacket(
          {
            level: selectionPacket.level,
            desired,
            fallback: selectionPacket.fallback,
            reason: selectionPacket.reason,
          },
          runtime,
        );
      }

      // Full still resident: pre-skin selected compact; draw uses full fallback.
      if (uploadedLevel === 'full') {
        if (selectionPacket.level === 'full') return selectionPacket;
        const runtime = levelRuntime[selectionPacket.level];
        if (!runtime) return fullPacket('level-runtime-missing');
        skinVertices(
          runtime.skinData,
          boneMatrices,
          bindMatrixInverse,
          matrixWorld,
          runtime.positions,
          runtime.normals,
        );
        return selectedPacket(
          {
            level: selectionPacket.level,
            desired,
            fallback: selectionPacket.fallback,
            reason: selectionPacket.reason,
          },
          runtime,
        );
      }

      // Compact resident pending replacement: skin only trustworthy uploaded topology.
      const resident = levelRuntime[uploadedLevel];
      if (!resident) {
        return skipPacket('resident-runtime-missing', selectionPacket);
      }
      skinVertices(
        resident.skinData,
        boneMatrices,
        bindMatrixInverse,
        matrixWorld,
        resident.positions,
        resident.normals,
      );
      return selectedPacket(
        {
          level: uploadedLevel,
          desired,
          fallback: true,
          reason: 'holding-resident-until-upload',
        },
        resident,
      );
    },
    /** Advance prev only for the compact topology that was actually drawn. */
    commitRasterPrev(selectionPacket) {
      if (!selectionPacket || selectionPacket.skipDraw || selectionPacket.level === 'full') return;
      const runtime = levelRuntime[selectionPacket.level];
      if (runtime) runtime.prevPositions.set(runtime.positions);
    },
    /**
     * Draw only streams that match resident upload topology.
     * Full fallback only while full is resident. Compact pending: hold the
     * uploaded resident (avoid disappearance) when runtime exists; else skip.
     */
    packetForDraw(selectionPacket) {
      const packet = selectionPacket ?? fullPacket('no-selection');
      if (packet.skipDraw === true) return packet;
      if (packet.level === uploadedLevel) return packet;
      if (uploadedLevel === 'full') return fullPacket('awaiting-mesh-upload');
      return residentHoldPacket(packet);
    },
    getRasterMeshUpload(textures) {
      const level = selectedLevel;
      if (level === 'full' || !levelRuntime[level]) {
        return Object.freeze({
          indices: full.indices,
          indexCount: full.indices.length,
          vertexCount: full.vertexCount,
          uvs: full.uvs,
          staticUvs: true,
          textures,
          lodLevel: 'full',
        });
      }
      const runtime = levelRuntime[level];
      return Object.freeze({
        indices: runtime.indices,
        indexCount: runtime.indices.length,
        vertexCount: runtime.skinData.vertexCount,
        uvs: runtime.uvs,
        staticUvs: true,
        textures,
        lodLevel: level,
      });
    },
    /**
     * Commit a completed topology upload. Seeds prev=current on the newly
     * resident compact level and re-dirties when selection raced ahead.
     */
    markUploaded(level = selectedLevel) {
      const next = level === 'medium' || level === 'distant' ? level : 'full';
      const transitioned = next !== uploadedLevel;
      uploadedLevel = next;
      // Async upload may complete after selection advanced — keep dirty.
      meshUploadDirty = selectedLevel !== uploadedLevel;
      if (transitioned && next !== 'full') {
        const runtime = levelRuntime[next];
        if (runtime) runtime.prevPositions.set(runtime.positions);
      }
      return Object.freeze({
        transitioned,
        uploadedLevel,
        selectedLevel,
        meshUploadDirty,
        invalidateMotion: transitioned,
      });
    },
    consumeMeshUploadDirty() {
      if (!meshUploadDirty) return false;
      meshUploadDirty = false;
      return true;
    },
    /**
     * Mocked owner dispatch: records packets that would reach raster draw.
     * Does not touch GPU/RHI.
     */
    mockDispatch(selectionPacket) {
      const draw = this.packetForDraw(selectionPacket);
      const reachedDraw = draw.skipDraw !== true && draw.indexCount > 0;
      return Object.freeze({
        ok: true,
        consumer: RASTER_LOD_CONSUMER,
        level: draw.level,
        vertexCount: draw.vertexCount,
        indexCount: draw.indexCount,
        triangleCount: draw.triangleCount,
        skipDraw: draw.skipDraw === true,
        shadow: 'full',
        optical: 'full',
        reachedDraw,
      });
    },
  };
}

/** Browser-safe optional package load used by the character layer / tests. */
export async function loadRasterLodPackage(options) {
  return loadOptionalLodPackage(options);
}

/** Fixed same-origin package directory for ordinary packaged web admission. */
export const CHARACTER_LOD_PACKAGE_ARTIFACT_REL = 'assets/character/lod-package';
export const CHARACTER_LOD_PACKAGE_BASE_URL = `/${CHARACTER_LOD_PACKAGE_ARTIFACT_REL}/`;
export const CHARACTER_LOD_PACKAGE_GLOBAL = '__AIR_CHARACTER_LOD_PACKAGE__';

function isLoopbackHostname(hostname) {
  return typeof hostname === 'string'
    && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

/** Loopback diagnostic route: explicit framePerf + characterRasterLod only. */
export function isLoopbackCharacterRasterLodQa({ hostname, search } = {}) {
  if (!isLoopbackHostname(hostname)) return false;
  const params = new URLSearchParams(search ?? '');
  return params.getAll('framePerf').length === 1 && params.get('framePerf') === '1'
    && params.getAll('characterRasterLod').length === 1
    && params.get('characterRasterLod') === '1';
}

/**
 * Accept only the build-authored default-off marker (present, activated:false,
 * fixed artifactRel). Missing/corrupt markers never admit ordinary packaged LOD.
 */
export function readCharacterLodPackageMarker(marker) {
  if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return null;
  if (marker.present !== true || marker.activated !== false) return null;
  if (marker.artifactRel !== CHARACTER_LOD_PACKAGE_ARTIFACT_REL) return null;
  return Object.freeze({
    present: true,
    optional: marker.optional === true,
    activated: false,
    artifactRel: CHARACTER_LOD_PACKAGE_ARTIFACT_REL,
  });
}

export function readInjectedCharacterLodPackageMarker(globalObject = globalThis) {
  try {
    return readCharacterLodPackageMarker(globalObject?.[CHARACTER_LOD_PACKAGE_GLOBAL]);
  } catch {
    return null;
  }
}

/**
 * Resolve ordinary vs loopback-QA package request.
 * Ordinary host: fixed same-origin directory only (no arbitrary package URL).
 * Loopback QA: optional caller `characterLodPackage` URL preserved separately.
 * Unpackaged / no marker / menu-only globals → no package request.
 */
export function resolveCharacterRasterLodAdmission({
  hostname,
  search,
  packageMarker,
  globalObject = globalThis,
} = {}) {
  if (isLoopbackCharacterRasterLodQa({ hostname, search })) {
    const params = new URLSearchParams(search ?? '');
    const packageBase = params.get('characterLodPackage');
    const hasBase = typeof packageBase === 'string' && packageBase.length > 0
      && params.getAll('characterLodPackage').length === 1;
    return Object.freeze({
      admitted: true,
      mode: 'loopback-qa',
      baseUrl: hasBase ? packageBase : undefined,
      packageUrl: hasBase ? undefined : null,
      marker: null,
    });
  }
  const marker = readCharacterLodPackageMarker(packageMarker)
    ?? readInjectedCharacterLodPackageMarker(globalObject);
  if (!marker) {
    return Object.freeze({
      admitted: false,
      mode: 'off',
      baseUrl: undefined,
      packageUrl: null,
      marker: null,
    });
  }
  return Object.freeze({
    admitted: true,
    mode: 'ordinary-packaged',
    baseUrl: CHARACTER_LOD_PACKAGE_BASE_URL,
    packageUrl: undefined,
    marker,
  });
}

/**
 * Loopback QA opt-in, or ordinary host with build-authored packaged marker.
 * Default / unpackaged / ambiguous flags → false. No package probe here.
 */
export function shouldEnableCharacterRasterLod(options = {}) {
  return resolveCharacterRasterLodAdmission(options).admitted;
}

function abortError(message = 'aborted') {
  if (typeof DOMException === 'function') {
    try {
      return new DOMException(message, 'AbortError');
    } catch {
      /* fall through */
    }
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

/**
 * Owns optional packaged-LOD IO: abort on cancel/exit, refuse stale commits.
 * Deterministic for Node lifecycle tests (slow pack / error / scene exit).
 */
export function createOptionalRasterLodAttachOwner() {
  let epoch = 0;
  /** @type {AbortController|null} */
  let controller = null;
  /** @type {Promise<object>|null} */
  let pending = null;
  let lastOutcome = 'idle';

  function isLive(ownerEpoch) {
    return epoch === ownerEpoch && controller != null && !controller.signal.aborted;
  }

  function cancel(reason = 'cancelled') {
    epoch += 1;
    const prior = controller;
    controller = null;
    pending = null;
    lastOutcome = typeof reason === 'string' ? reason : 'cancelled';
    if (prior) {
      try {
        prior.abort(reason instanceof Error ? reason : abortError(String(reason)));
      } catch {
        try { prior.abort(); } catch { /* ignore */ }
      }
    }
    return epoch;
  }

  /**
   * @template T
   * @param {(ctx: { signal: AbortSignal, epoch: number, isLive: () => boolean }) => Promise<T>} work
   * @returns {Promise<{ ok: boolean, result?: T, stale?: boolean, aborted?: boolean, error?: unknown, issues: readonly string[] }>}
   */
  function run(work) {
    if (typeof work !== 'function') throw new TypeError('work required');
    if (controller) {
      try { controller.abort(abortError('superseded')); } catch { /* ignore */ }
    }
    epoch += 1;
    const ownerEpoch = epoch;
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    controller = ac;
    const signal = ac?.signal;
    const live = () => isLive(ownerEpoch);

    const job = (async () => {
      try {
        if (!live()) {
          lastOutcome = 'stale';
          return { ok: false, stale: true, issues: Object.freeze(['stale-or-cancelled']) };
        }
        const result = await work({ signal, epoch: ownerEpoch, isLive: live });
        if (!live()) {
          lastOutcome = 'stale';
          return { ok: false, stale: true, issues: Object.freeze(['stale-or-cancelled']) };
        }
        lastOutcome = 'ok';
        return { ok: true, result, issues: Object.freeze([]) };
      } catch (error) {
        if (error?.name === 'AbortError' || !live()) {
          lastOutcome = 'aborted';
          return { ok: false, aborted: true, issues: Object.freeze(['aborted']) };
        }
        lastOutcome = 'error';
        return {
          ok: false,
          error,
          issues: Object.freeze([String(error?.message || error)]),
        };
      } finally {
        if (pending === job) pending = null;
        if (controller === ac) controller = null;
      }
    })();
    pending = job;
    return job;
  }

  return {
    cancel,
    run,
    isLive,
    get epoch() { return epoch; },
    get pending() { return pending; },
    get lastOutcome() { return lastOutcome; },
  };
}
