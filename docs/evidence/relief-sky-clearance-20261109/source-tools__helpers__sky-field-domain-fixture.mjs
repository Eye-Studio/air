import { buildEarthHouseSkyFixture, geometricSkyVisibility } from '../earth-house-sky-fixture.mjs';
import { loadEarthSpawnPatch } from '../../native/tools/earth-terrain-assets.mjs';
import { describeSkyRadianceField } from '../../engine/render/sky-radiance-field-state.mjs';

const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const xyz = v => ({ x: v[0], y: v[1], z: v[2] });
const vector = v => [v.x, v.y, v.z];
const elevations = [60, 15, 1, 0, -1, -6, -18];
const heights = [0.005, 2, 8, 16];
const offsets = [-16, 0, 16];
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
function optionsOnly(options, keys, label) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(options))
    || Reflect.ownKeys(options).some(key => !keys.includes(key))) {
    throw TypeError(`Invalid ${label} options`);
  }
}

/** CPU-only qualification INPUT, not certification of the 32 m field domain.
 * Positions/altitudes remain F64; render_origin is body-relative, not world XYZ.
 * Grid heights are above the near receiver's DEM level (not resnapped to DEM).
 * Geometry, terrain, directions and visibility occur once, shared by Sun cases.
 */
export async function buildSkyFieldDomainFixture(options = {}) {
  optionsOnly(options, ['sceneSeed', 'assetRoot', 'sunElevations', 'sunAzimuthDegrees'], 'sky field domain');
  for (const key of Object.keys(options)) {
    if (options[key] === undefined) throw TypeError(`${key} must not be undefined`);
  }
  const { sunElevations = elevations, sunAzimuthDegrees = 0, ...sceneOptions } = options;
  if (!Array.isArray(sunElevations) || sunElevations.length < 1 || sunElevations.length > 9
    || Array.from(sunElevations).some(v => !Number.isFinite(v) || v < -90 || v > 90)
    || new Set(sunElevations).size !== sunElevations.length) {
    throw RangeError('sunElevations must be a dense array of 1..9 unique finite degrees in [-90, 90]');
  }
  if (!Number.isFinite(sunAzimuthDegrees) || sunAzimuthDegrees < 0 || sunAzimuthDegrees >= 360) {
    throw RangeError('sunAzimuthDegrees must be finite degrees in [0, 360)');
  }
  const selectedElevations = [...sunElevations];
  const sky = await buildEarthHouseSkyFixture({ ...sceneOptions, directionCount: 256 });
  const patch = await loadEarthSpawnPatch(sceneOptions);
  const near = sky.samples.find(s => s.name === 'doorway-near');
  if (!near) throw Error('Actual doorway-near receiver missing');
  const anchor = near.worldPosition.map((v, i) => v + sky.up[i] * 8);
  const anchorPosition = sub(sub(anchor, sky.worldCenter), sky.render_origin);
  const origins = [], excludedOrigins = [];
  const addOrigin = (name, worldPosition, details) => {
    const ground = patch.queryWorld(xyz(worldPosition));
    if (!ground) throw Error(`Missing actual DEM at ${name}`);
    const terrainClearance = dot(sub(worldPosition, vector(ground.point)), sky.up);
    const anchorDistance = Math.hypot(...sub(worldPosition, anchor));
    const record = { name, worldPosition, ...details, terrainClearance, anchorDistance };
    if (terrainClearance < 0 || anchorDistance > 32) {
      excludedOrigins.push({ ...record, reason: terrainClearance < 0 ? 'underground' : 'outside-radius' });
      return;
    }
    // Subtract body center and body-relative render origin BEFORE any F32 store.
    const position = sub(sub(worldPosition, sky.worldCenter), sky.render_origin);
    origins.push({ ...record, position,
      physicalHeight: Math.hypot(...sub(worldPosition, sky.worldCenter)) - sky.geometry.body_radius,
      visibility: sky.directions.map(({ direction }) =>
        Number(geometricSkyVisibility(sky.geometry, position, direction))) });
  };
  for (const sample of sky.samples) {
    addOrigin(sample.name, [...sample.worldPosition], { kind: 'actual-receiver',
      authoredPosition: [...sample.authoredPosition], floorBias: sample.floorBias });
  }
  addOrigin('field-anchor', [...anchor], { kind: 'field-anchor' });
  if (!origins.some(o => o.kind === 'field-anchor')) {
    throw Error('Field anchor failed DEM/radius checks');
  }
  for (const east of offsets) for (const north of offsets) for (const height of heights) {
    const worldPosition = near.worldPosition.map((v, i) => v + sky.east[i] * east
      + sky.north[i] * north + sky.up[i] * (height - near.floorBias));
    addOrigin(`grid:e${east}:n${north}:h${height}`, worldPosition,
      { kind: 'grid', eastOffset: east, northOffset: north, heightAboveNearTerrain: height });
  }
  if (origins.filter(o => o.kind === 'actual-receiver').length !== 3) {
    throw Error('Actual receivers failed DEM/radius checks');
  }
  const azimuth = sunAzimuthDegrees * Math.PI / 180;
  const horizontal = sunAzimuthDegrees === 0 ? sky.east
    : sky.east.map((v, i) => v * Math.cos(azimuth) + sky.north[i] * Math.sin(azimuth));
  const descriptors = selectedElevations.map(elevationDegrees => {
    const radians = elevationDegrees * Math.PI / 180;
    // Keep the original east-plane arithmetic exactly for the default azimuth.
    const sunDirection = sky.up.map((v, i) => v * Math.sin(radians) + horizontal[i] * Math.cos(radians));
    const descriptor = { enabled: true, indirectEnabled: true, atmosphereEnabled: true, sunEnabled: true,
      bodyId: 'earth', modelRevision: 'sky-component-v1', bodyCenter: [...sky.worldCenter],
      radius: sky.geometry.body_radius, anchor: [...anchor], east: [...sky.east], up: [...sky.up],
      north: [...sky.north], sunDirection, sunIntensity: 36, atmosphereDensity: 1,
      atmosphereThickness: 1, resolution: [64, 32] };
    const described = describeSkyRadianceField(descriptor);
    return { elevationDegrees, descriptor: described.snapshot, key: described.key };
  });
  const queryCount = descriptors.length * origins.length * sky.directions.length;
  if (queryCount >= 100000) throw RangeError('Sky domain query budget exceeded');
  return freeze({ version: 1, geometry: sky.geometry, terrain: sky.terrain, player_index: sky.player_index,
    worldCenter: sky.worldCenter, render_origin: sky.render_origin, renderOrigin: sky.renderOrigin,
    up: sky.up, east: sky.east, north: sky.north, anchor, anchorPosition, radiusMeters: 32,
    origins, excludedOrigins, directions: sky.directions, descriptors, queryCount,
    readbackLayout: 'descriptor/origin/direction/RGB; tightly packed, no alpha',
    provenance: { ...sky.provenance, gridHeights: heights, gridOffsets: offsets,
      limits: [...sky.provenance.limits,
        'DEM excludes underground origins; masks contain authored boxes/spheres only, not terrain/body/actors.',
        '32 m is a proposed test radius, NOT an accepted lookup domain.',
        'No GPU radiance, pipeline, image or cost validation is performed.'] } });
}

function readback(values, count, label) {
  if (!(Array.isArray(values) || values instanceof Float32Array || values instanceof Float64Array)
    || values.length !== count) throw TypeError(`${label}: expected ${count} tightly packed RGB values`);
  for (let i = 0; i < count; i++) {
    if (typeof values[i] !== 'number' || !Number.isFinite(values[i]) || values[i] < 0) {
      throw RangeError(`${label}: invalid radiance at ${i}`);
    }
  }
}
function comparison(exact, lookup, floor) {
  const absoluteError = exact.map((v, i) => Math.abs(lookup[i] - v));
  return { exact, lookup, absoluteError,
    relativeError: absoluteError.map((v, i) => v / Math.max(Math.abs(exact[i]), floor)) };
}

/** Pure summary; no pass/fail thresholds or automatic domain admission.
 * Means keep all cosine weights, INCLUDING occluded samples as zero. Never
 * renormalize by visible count. Dark floor has absolute radiance units.
 */
export function summarizeSkyFieldDomainErrors(fixture, exact, lookup, options = {}) {
  optionsOnly(options, ['darkAbsoluteFloor'], 'sky field error');
  const { darkAbsoluteFloor = 1e-6 } = options;
  if (!(Number.isFinite(darkAbsoluteFloor) && darkAbsoluteFloor > 0)) throw RangeError('Invalid dark absolute floor');
  const { origins, directions, descriptors, queryCount } = fixture ?? {};
  if (!Array.isArray(origins) || !origins.length || !Array.isArray(directions) || !directions.length
    || !Array.isArray(descriptors) || !descriptors.length
    || queryCount !== origins.length * directions.length * descriptors.length || queryCount >= 100000) {
    throw TypeError('Invalid sky domain fixture');
  }
  if (Array.from(directions).some(d => d?.weight !== 1 / directions.length)
    || Array.from(origins).some(o => !Array.isArray(o?.visibility) || o.visibility.length !== directions.length
      || Array.from(o.visibility).some(v => v !== 0 && v !== 1))) throw TypeError('Invalid cosine weights or visibility');
  readback(exact, queryCount * 3, 'exact');
  readback(lookup, queryCount * 3, 'lookup');
  const results = [];
  let cursor = 0;
  for (const [descriptorIndex, descriptor] of descriptors.entries()) for (const origin of origins) {
    const meanExact = [0, 0, 0], meanLookup = [0, 0, 0];
    const visibleExact = [0, 0, 0], visibleLookup = [0, 0, 0];
    const maxAbsoluteError = [0, 0, 0], maxRelativeError = [0, 0, 0];
    for (const [j, direction] of directions.entries()) for (let c = 0; c < 3; c++, cursor++) {
      const a = exact[cursor], b = lookup[cursor], error = Math.abs(b - a);
      meanExact[c] += a * direction.weight;
      meanLookup[c] += b * direction.weight;
      visibleExact[c] += a * direction.weight * origin.visibility[j];
      visibleLookup[c] += b * direction.weight * origin.visibility[j];
      maxAbsoluteError[c] = Math.max(maxAbsoluteError[c], error);
      maxRelativeError[c] = Math.max(maxRelativeError[c], error / Math.max(Math.abs(a), darkAbsoluteFloor));
    }
    results.push({ descriptorIndex, elevationDegrees: descriptor.elevationDegrees, origin: origin.name,
      unoccludedMean: comparison(meanExact, meanLookup, darkAbsoluteFloor),
      visibilityWeightedMean: comparison(visibleExact, visibleLookup, darkAbsoluteFloor),
      pointwise: { maxAbsoluteError, maxRelativeError,
        maxComponentAbsoluteError: Math.max(...maxAbsoluteError),
        maxComponentRelativeError: Math.max(...maxRelativeError) } });
  }
  return { darkAbsoluteFloor, queryCount, results,
    maxComponentAbsoluteError: Math.max(...results.map(r => r.pointwise.maxComponentAbsoluteError)),
    maxComponentRelativeError: Math.max(...results.map(r => r.pointwise.maxComponentRelativeError)) };
}
