/** Isolated forest/city distance LOD selection contract.
 * Classifies authored static tree units into near mesh, intermediate proxy, or
 * far grouped (voxel/impostor) slots from existing tree metadata/bounds.
 * Backend-neutral CPU policy only: does NOT draw proxies, change frame
 * admission, alter static-world uploads, or cull shadow casters. */

export const FOREST_DISTANCE_LOD_BAND = Object.freeze({
  NEAR_MESH: 'near-mesh',
  PROXY: 'proxy',
  FAR_GROUP: 'far-group',
});

export const FOREST_DISTANCE_LOD_FAR_KIND = Object.freeze({
  VOXEL: 'voxel',
  IMPOSTOR: 'impostor',
});

/** Candidate thresholds only. Not host/render defaults. Projected height uses
 * vertical FOV and render height the same way as character ray-lod. */
export const FOREST_DISTANCE_LOD_POLICY = Object.freeze({
  nearEnterPx: 180,
  nearExitPx: 140,
  proxyEnterPx: 64,
  proxyExitPx: 48,
  cellMeters: 24,
  impostorEnterPx: 28,
  impostorExitPx: 20,
  minDistanceMeters: 0.05,
  maxLocalMeters: 1e6,
});

const BAND = FOREST_DISTANCE_LOD_BAND;
const FAR = FOREST_DISTANCE_LOD_FAR_KIND;
const P = FOREST_DISTANCE_LOD_POLICY;

const finite3 = v => (Array.isArray(v) || ArrayBuffer.isView(v))
  && v.length === 3 && [...v].every(Number.isFinite);

function vector3(value, label) {
  const out = Array.isArray(value) || ArrayBuffer.isView(value)
    ? Array.from(value)
    : ['x', 'y', 'z'].map(k => value?.[k]);
  if (out.length !== 3 || !out.every(Number.isFinite)) throw TypeError(`Finite ${label} vec3 required`);
  return out;
}

function orderedBounds(bounds, label) {
  const min = vector3(bounds?.min, `${label}.min`);
  const max = vector3(bounds?.max, `${label}.max`);
  if (min.some((v, i) => v > max[i])) throw RangeError(`Ordered ${label} required`);
  if ([...min, ...max].some(v => Math.abs(v) > P.maxLocalMeters))
    throw RangeError(`${label} must stay mesh-local metres`);
  return { min, max };
}

function validatePolicy(policy) {
  const keys = ['nearEnterPx', 'nearExitPx', 'proxyEnterPx', 'proxyExitPx',
    'cellMeters', 'impostorEnterPx', 'impostorExitPx', 'minDistanceMeters', 'maxLocalMeters'];
  for (const key of keys) {
    const value = policy[key];
    if (!Number.isFinite(value) || value <= 0) throw RangeError(`Positive finite ${key} required`);
  }
  if (!(policy.nearEnterPx > policy.nearExitPx && policy.nearExitPx > policy.proxyEnterPx
    && policy.proxyEnterPx > policy.proxyExitPx && policy.proxyExitPx > policy.impostorEnterPx
    && policy.impostorEnterPx > policy.impostorExitPx))
    throw RangeError('LOD pixel thresholds must be strictly descending enter/exit pairs');
  if (policy.cellMeters > 256 || policy.maxLocalMeters > 1e7) throw RangeError('Cell/local LOD bounds exceeded');
  return policy;
}

/** Mesh-local AABB from forest.trees metadata (east/up/south frame). */
export function forestTreeLocalBounds(tree) {
  if (!tree || typeof tree !== 'object') throw TypeError('Tree metadata required');
  const { east, north, height, radius, groundHeight = 0 } = tree;
  if (![east, north, height, radius, groundHeight].every(Number.isFinite)
    || height <= 0 || radius <= 0 || height > 200 || radius > 20
    || Math.abs(east) > P.maxLocalMeters || Math.abs(north) > P.maxLocalMeters
    || Math.abs(groundHeight) > 200)
    throw RangeError('Finite authored tree east/north/height/radius/groundHeight required');
  const z = -north;
  const pad = radius * Math.SQRT2;
  return {
    min: [east - pad, groundHeight, z - pad],
    max: [east + pad, groundHeight + height, z + pad],
  };
}

export function projectedHeightPixels({
  bounds, cameraLocal, fovYRadians, renderHeight, minDistanceMeters = P.minDistanceMeters,
} = {}) {
  if (!finite3(cameraLocal) || [...cameraLocal].some(v => Math.abs(v) > P.maxLocalMeters))
    throw TypeError('Mesh-local finite camera required');
  if (!Number.isFinite(fovYRadians) || fovYRadians <= 0 || fovYRadians >= Math.PI)
    throw RangeError('Vertical FOV radians in (0,pi) required');
  if (!Number.isFinite(renderHeight) || renderHeight < 16 || renderHeight > 8192)
    throw RangeError('Render height 16..8192 required');
  if (!Number.isFinite(minDistanceMeters) || minDistanceMeters <= 0)
    throw RangeError('Positive minDistanceMeters required');
  const { min, max } = orderedBounds(bounds, 'bounds');
  const center = min.map((v, i) => (v + max[i]) * 0.5);
  const heightM = Math.max(1e-6, max[1] - min[1]);
  const delta = center.map((v, i) => v - cameraLocal[i]);
  const distM = Math.max(minDistanceMeters, Math.hypot(...delta));
  const pixels = (heightM / distM) / (2 * Math.tan(fovYRadians * 0.5)) * renderHeight;
  if (!Number.isFinite(pixels) || pixels < 0) throw RangeError('Projected size overflow');
  return pixels;
}

function rawBand(pixels, policy) {
  if (pixels >= policy.nearEnterPx) return BAND.NEAR_MESH;
  if (pixels >= policy.proxyEnterPx) return BAND.PROXY;
  return BAND.FAR_GROUP;
}

/** Hysteresis against the previous band for one unit. Unknown previous uses enter thresholds only. */
export function applyForestDistanceLodHysteresis(pixels, previousBand = null, policy = P) {
  const Q = validatePolicy({ ...P, ...policy });
  if (!Number.isFinite(pixels) || pixels < 0) throw RangeError('Non-negative projected pixels required');
  if (previousBand != null && !Object.values(BAND).includes(previousBand))
    throw TypeError('Previous band must be a known LOD band or null');
  if (previousBand === BAND.NEAR_MESH) {
    if (pixels >= Q.nearExitPx) return BAND.NEAR_MESH;
    if (pixels >= Q.proxyEnterPx) return BAND.PROXY;
    return BAND.FAR_GROUP;
  }
  if (previousBand === BAND.PROXY) {
    if (pixels >= Q.nearEnterPx) return BAND.NEAR_MESH;
    if (pixels >= Q.proxyExitPx) return BAND.PROXY;
    return BAND.FAR_GROUP;
  }
  if (previousBand === BAND.FAR_GROUP) {
    if (pixels >= Q.nearEnterPx) return BAND.NEAR_MESH;
    if (pixels >= Q.proxyEnterPx) return BAND.PROXY;
    return BAND.FAR_GROUP;
  }
  return rawBand(pixels, Q);
}

function farKindForPixels(pixels, previousKind, policy) {
  if (previousKind === FAR.IMPOSTOR) {
    if (pixels >= policy.impostorExitPx) return FAR.IMPOSTOR;
    return FAR.VOXEL;
  }
  if (previousKind === FAR.VOXEL) {
    if (pixels >= policy.impostorEnterPx) return FAR.IMPOSTOR;
    return FAR.VOXEL;
  }
  return pixels >= policy.impostorEnterPx ? FAR.IMPOSTOR : FAR.VOXEL;
}

function cellKey(bounds, cellMeters) {
  const cx = Math.floor(((bounds.min[0] + bounds.max[0]) * 0.5) / cellMeters);
  const cz = Math.floor(((bounds.min[2] + bounds.max[2]) * 0.5) / cellMeters);
  return `${cx}:${cz}`;
}

function unitFromTree(tree, index) {
  const bounds = forestTreeLocalBounds(tree);
  const id = Number.isInteger(tree.id) ? tree.id : index;
  if (!Number.isInteger(id) || id < 0) throw RangeError('Non-negative integer tree id/index required');
  const indexStart = tree.indexStart;
  const indexCount = tree.indexCount;
  if (indexStart != null || indexCount != null) {
    if (!Number.isInteger(indexStart) || indexStart < 0 || !Number.isInteger(indexCount) || indexCount <= 0
      || indexCount % 3 !== 0)
      throw RangeError('Tree indexStart/indexCount must address whole triangles');
  }
  return Object.freeze({
    id,
    bounds: Object.freeze({ min: Object.freeze(bounds.min), max: Object.freeze(bounds.max) }),
    indexStart: indexStart ?? null,
    indexCount: indexCount ?? null,
    height: tree.height,
    radius: tree.radius,
  });
}

/**
 * Per-view selection state. Keyed by viewId so stereo/Compare cannot inherit
 * another camera's hysteresis or cull decisions.
 */
export function createForestDistanceLodSelector({ policy = {}, trees = [] } = {}) {
  const Q = validatePolicy({ ...P, ...policy });
  if (!Array.isArray(trees)) throw TypeError('Tree metadata array required');
  const units = Object.freeze(trees.map(unitFromTree));
  const views = new Map();
  let closed = false;

  const alive = () => { if (closed) throw Error('Forest distance LOD selector disposed'); };

  function previousFor(viewId) {
    return views.get(viewId) ?? null;
  }

  return {
    policy: Q,
    units,
    select({
      viewId = 'mono',
      cameraLocal,
      fovYRadians,
      renderHeight,
      previous = undefined,
    } = {}) {
      alive();
      if (typeof viewId !== 'string' || !viewId || viewId.length > 64)
        throw TypeError('Non-empty viewId string required');
      if (!finite3(cameraLocal)) throw TypeError('Mesh-local cameraLocal required');
      const prior = previous === undefined ? previousFor(viewId) : previous;
      if (prior != null) {
        if (typeof prior !== 'object' || prior.viewId !== viewId || !(prior.bands instanceof Map))
          throw TypeError('Previous selection must belong to the same viewId');
      }

      const near = [];
      const proxy = [];
      const farUnits = [];
      const bands = new Map();

      for (const unit of units) {
        const pixels = projectedHeightPixels({
          bounds: unit.bounds, cameraLocal, fovYRadians, renderHeight,
          minDistanceMeters: Q.minDistanceMeters,
        });
        const previousBand = prior?.bands.get(unit.id) ?? null;
        const band = applyForestDistanceLodHysteresis(pixels, previousBand, Q);
        bands.set(unit.id, band);
        const record = Object.freeze({
          id: unit.id,
          band,
          pixels,
          bounds: unit.bounds,
          indexStart: unit.indexStart,
          indexCount: unit.indexCount,
        });
        if (band === BAND.NEAR_MESH) near.push(record);
        else if (band === BAND.PROXY) proxy.push(record);
        else farUnits.push({ record, pixels });
      }

      // Far grouping never absorbs near/proxy coverage. Kind hysteresis is
      // per cell key under this viewId only.
      const groups = new Map();
      for (const { record, pixels } of farUnits) {
        const key = cellKey(record.bounds, Q.cellMeters);
        let group = groups.get(key);
        if (!group) {
          group = {
            key,
            members: [],
            min: record.bounds.min.slice(),
            max: record.bounds.max.slice(),
            pixelsMax: pixels,
          };
          groups.set(key, group);
        }
        group.members.push(record);
        group.pixelsMax = Math.max(group.pixelsMax, pixels);
        for (let i = 0; i < 3; i++) {
          group.min[i] = Math.min(group.min[i], record.bounds.min[i]);
          group.max[i] = Math.max(group.max[i], record.bounds.max[i]);
        }
      }

      const farGroupKinds = new Map();
      const farGroups = Object.freeze([...groups.values()].map(group => {
        const kind = farKindForPixels(group.pixelsMax, prior?.farGroupKinds?.get(group.key) ?? null, Q);
        farGroupKinds.set(group.key, kind);
        return Object.freeze({
          key: group.key,
          kind,
          memberIds: Object.freeze(group.members.map(m => m.id)),
          members: Object.freeze(group.members.slice()),
          bounds: Object.freeze({
            min: Object.freeze(group.min.slice()),
            max: Object.freeze(group.max.slice()),
          }),
          pixelsMax: group.pixelsMax,
        });
      }));

      const selection = Object.freeze({
        viewId,
        policy: Q,
        near: Object.freeze(near),
        proxy: Object.freeze(proxy),
        farGroups,
        bands,
        farGroupKinds,
        counts: Object.freeze({
          near: near.length,
          proxy: proxy.length,
          farUnits: farUnits.length,
          farGroups: farGroups.length,
          total: units.length,
        }),
      });
      views.set(viewId, selection);
      return selection;
    },
    clearView(viewId) {
      alive();
      views.delete(viewId);
    },
    dispose() {
      closed = true;
      views.clear();
    },
  };
}
