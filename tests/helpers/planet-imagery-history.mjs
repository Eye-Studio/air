import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const compact = source => source.replace(/\s+/g, '');
const wrongTerrainSample = compact(
  'textureSampleLevel(terrainTexture, groundSampler, pixelUv, lod, BMNG_TERRAIN_ACTIVE_LAYER)');
const reviewedPlanetBlockHashes = new Set([
  '496a1473f1c0d8e7e76fee66537a18d1316fb2523fa057c38e439b947d116ab3',
  '2c488e49ec3efa5cedca3c8eccfc749b91027fe619e4ecba7dccff91e18bf5af',
  '85ae54181627c4631102cb69d3e9bb3ca399d0af08b6e13b0d2f2adadcca7b07',
  // Opt-in native cross-level WGSL candidate; strip to the single-layer array oracle below.
  '53a3e4c892725aedb00c37ae04d42a01de5dd05c2a8427abefd2d730eae07b85',
  'cd83a92e909ff7f781e6cd36c16ea800633dd1f53d2019b98ec7ae0b519d5e0f',
]);

/** Material before `intersectBox` after guarded cross-level inverse (scene body-query oracle). */
export const REVIEWED_SINGLE_LAYER_ARRAY_MATERIAL_SHA256 =
  'cd83a92e909ff7f781e6cd36c16ea800633dd1f53d2019b98ec7ae0b519d5e0f';

const crossLevelHelperPrefixSource = `const BMNG_PRIMARY_PHYSICAL_SCALE: f32 = 10.0;

fn bmngPrimaryPhysicalLayer() -> u32 {
  return u32(clamp(round(u.bmngTerrainBlend.x / BMNG_PRIMARY_PHYSICAL_SCALE), 0.0, 1.0));
}

fn bmngCrossLevelBlendWeight() -> f32 {
  return clamp(
    u.bmngTerrainBlend.x - f32(bmngPrimaryPhysicalLayer()) * BMNG_PRIMARY_PHYSICAL_SCALE,
    0.0,
    1.0);
}

fn bmngTerrainPrimaryLayer() -> u32 {
  return bmngPrimaryPhysicalLayer();
}

fn bmngTerrainSecondaryLayer() -> u32 {
  return 1u - bmngTerrainPrimaryLayer();
}

fn bmngTerrainSecondaryIntervalReady(bounds: vec4f) -> bool {
  return bounds.x > bounds.w + 0.0001
    && bounds.z > bounds.y + 0.0001;
}

`;
const crossLevelHelperPrefix = compact(crossLevelHelperPrefixSource);

const crossLevelBlendBranchSource = `  let blendWeight = bmngCrossLevelBlendWeight();
  let secondaryBounds = u.bmngTerrainSecondaryBounds;
  let crossLevel = blendWeight > 0.0001
    && bmngTerrainSecondaryIntervalReady(secondaryBounds);
  if (crossLevel) {
    let primaryLayer = bmngTerrainPrimaryLayer();
    let secondaryLayer = bmngTerrainSecondaryLayer();
    let primary = bmngTerrainChildSample(u.terrainTile, primaryLayer, normal, footprint);
    let secondary = bmngTerrainChildSample(
      secondaryBounds, secondaryLayer, normal, footprint);
    if (primary.a < 0.0001 && secondary.a < 0.0001) {
      return groundColor;
    }
    if (primary.a > 0.0001 && secondary.a < 0.0001) {
      let imagery = primary.rgb / max(primary.a, 0.000001);
      return mix(groundColor, imagery, primary.a);
    }
    if (secondary.a > 0.0001 && primary.a < 0.0001) {
      let imagery = secondary.rgb / max(secondary.a, 0.000001);
      return mix(groundColor, imagery, secondary.a);
    }
    let primImagery = primary.rgb / max(primary.a, 0.000001);
    let secImagery = secondary.rgb / max(secondary.a, 0.000001);
    let imagery = mix(primImagery, secImagery, blendWeight);
    let alpha = max(primary.a, secondary.a * blendWeight);
    return mix(groundColor, imagery, alpha);
  }
`;
const crossLevelBlendBranch = compact(crossLevelBlendBranchSource);

const primaryLayerChildCallSource =
  'bmngTerrainChildSample(u.terrainTile, bmngTerrainPrimaryLayer(), normal, footprint)';
const frozenPrimaryLayerChildCallSource =
  'bmngTerrainChildSample(u.terrainTile, 0u, normal, footprint)';

const original = compact(`
fn sampleGroundTexture(normal: vec3f) -> vec3f {
  let uTex = atan2(normal.z, normal.x) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  var groundColor = pow(textureSampleLevel(groundTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb, vec3f(1.04));
  if (u.terrainTile.x > 0.5) {
    let lon = atan2(normal.z, normal.x) * 180.0 / 3.14159265;
    let lat = asin(clamp(normal.y, -1.0, 1.0)) * 180.0 / 3.14159265;
    let inside = step(u.terrainTile.y, lon) * step(lon, u.terrainTile.z) *
      step(u.terrainTile.w, lat) * step(lat, u.terrainTile.x);
    if (inside > 0.5) {
      let tuv = vec2f(
        (lon - u.terrainTile.y) / max(0.0001, u.terrainTile.z - u.terrainTile.y),
        (u.terrainTile.x - lat) / max(0.0001, u.terrainTile.x - u.terrainTile.w)
      );
      let normalTile = textureSampleLevel(terrainTexture, groundSampler, clamp(tuv, vec2f(0.0), vec2f(1.0)), 0.0).rgb;
      let tileNormal = normalize(normalTile * 2.0 - 1.0);
      let hill = clamp(tileNormal.z * 0.55 + tileNormal.y * 0.30 + 0.35, 0.0, 1.0);
      let reliefCol = mix(vec3f(0.17, 0.20, 0.18), vec3f(0.75, 0.72, 0.61), hill);
      groundColor = mix(groundColor, reliefCol, 0.72);
    }
  }
  return groundColor;
}
fn sampleNightTexture(normal: vec3f) -> vec3f {
  let uTex = atan2(normal.z, normal.x) / 6.2831853 + 0.5;
  let vTex = 0.5 - asin(clamp(normal.y, -1.0, 1.0)) / 3.14159265;
  let lights = textureSampleLevel(nightTexture, groundSampler, vec2f(uTex, vTex), 0.0).rgb;
  return pow(max(lights, vec3f(0.0)), vec3f(1.55));
}
`);

function planetImageryBlockBounds(dense) {
  const begin = dense.indexOf('constOVERVIEW_PARENT_GRAZING_INCIDENCE_MIN');
  if (begin < 0) return { begin: -1, end: -1 };
  const end = dense.indexOf('fnintersectBox(', begin);
  return { begin, end };
}

/** Undo inherited Naga-invalid terrain array sample argument order before projection. */
export function undoBmngTerrainSampleArgOrder(source) {
  return source.replace(
    /textureSampleLevel\(terrainTexture,\s*groundSampler,\s*pixelUv,\s*lod,\s*BMNG_TERRAIN_ACTIVE_LAYER\)/g,
    'textureSampleLevel(terrainTexture, groundSampler, pixelUv, BMNG_TERRAIN_ACTIVE_LAYER, lod)');
}

/** Drop layer-0 array index from the reviewed photo block for frozen reflection transport hashes. */
export function projectBmngTerrainArraySampleForHistory(source) {
  const dense = compact(undoBmngTerrainSampleArgOrder(source));
  return dense
    .replace(/constBMNG_TERRAIN_ACTIVE_LAYER:u32=0u;/g, '')
    .replace(
      compact('textureSampleLevel(terrainTexture, groundSampler, pixelUv, BMNG_TERRAIN_ACTIVE_LAYER, lod)'),
      compact('textureSampleLevel(terrainTexture, groundSampler, pixelUv, lod)'));
}

/**
 * Strip only the guarded opt-in native cross-level WGSL candidate (not primary lon span math).
 * Requires the exact independently reviewed helper prefix, blend branch, and primary child call.
 */
export function stripBmngCrossLevelSceneCandidatesForHistory(source) {
  const dense = compact(source);
  if (!dense.includes(crossLevelHelperPrefix) && !dense.includes(crossLevelBlendBranch)) {
    return source;
  }
  assert.equal(dense.split(crossLevelHelperPrefix).length, 2,
    'one independently reviewed cross-level helper prefix');
  const packed = source === dense;
  const helperPrefix = packed ? crossLevelHelperPrefix : crossLevelHelperPrefixSource;
  const blendBranch = packed ? crossLevelBlendBranch : crossLevelBlendBranchSource;
  const primaryCall = packed ? compact(primaryLayerChildCallSource) : primaryLayerChildCallSource;
  const frozenCall = packed ? compact(frozenPrimaryLayerChildCallSource) : frozenPrimaryLayerChildCallSource;
  let work = source.replace(helperPrefix, '');
  assert.equal(compact(work).split(crossLevelBlendBranch).length, 2,
    'one independently reviewed cross-level blend branch');
  work = work.replace(blendBranch, '');
  assert.equal(work.split(primaryCall).length, 2,
    'one primary bmngTerrainChildSample call site');
  work = work.replace(primaryCall, frozenCall);
  const { begin, end } = planetImageryBlockBounds(compact(work));
  if (begin >= 0 && end > begin) {
    const blockHash = createHash('sha256').update(compact(work).slice(begin, end)).digest('hex');
    assert.equal(blockHash, REVIEWED_SINGLE_LAYER_ARRAY_MATERIAL_SHA256,
      'stripped planetary block must match the frozen single-layer array oracle');
  }
  return work;
}

// Isolate the GPU-verified photo/axis/partial-coverage change, retaining transport hashes.
export function restorePlanetImageryHistory(source) {
  let dense = stripBmngCrossLevelSceneCandidatesForHistory(
    undoBmngTerrainSampleArgOrder(source));
  const { begin, end } = planetImageryBlockBounds(dense);
  if (begin < 0 || end <= begin) {
    return dense;
  }
  const blockHash = createHash('sha256').update(dense.slice(begin, end)).digest('hex');
  assert.ok(reviewedPlanetBlockHashes.has(blockHash), 'exact reviewed planetary photo block');
  const callWithView = compact(`// Use the actual ray segment, not the camera's height above reference datum.
    let photoFootprint = dist * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0);
    let groundTex = sampleGroundTexture(bodyN, photoFootprint, rd);`);
  const callFootprint = compact(`// Use the actual ray segment, not the camera's height above reference datum.
    let photoFootprint = dist * tan(radians(uFov()) * 0.5) / max(uResolution().y, 1.0);
    let groundTex = sampleGroundTexture(bodyN, photoFootprint);`);
  const restored = dense.slice(0, begin) + original + dense.slice(end);
  const call = restored.split(callWithView).length === 2 ? callWithView
    : restored.split(callFootprint).length === 2 ? callFootprint : null;
  assert.ok(call, 'one reviewed ray-footprint call site');
  assert.ok(!restored.includes(wrongTerrainSample),
    'terrain array sample must use u32 layer before f32 lod');
  return restored.replace(call, 'letgroundTex=sampleGroundTexture(bodyN);');
}
