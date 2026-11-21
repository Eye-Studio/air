(function () {
  // Inspection-scene glass/water view for shared web/native probes.
  // Concatenates createRayLiquidWGSL(); callers must load ray-liquid.js first.
  // Not particle-ball shading. Parent owns RHI/native probe + PNG review.

  function extractFloorFilmReaderSource(source, { sceneCurrentAdmission = false } = {}) {
    if (typeof source !== 'string' || !source.trim()) {
      throw new TypeError('floor film optics require shared floor-film ray reader source');
    }
    const begin = source.indexOf('// --- floor-film-ray-reader ---');
    const end = source.indexOf('// --- floor-film-ray-probe ---');
    if (begin < 0 || end < 0 || end <= begin) {
      throw new TypeError('floor film reader source missing reader/probe markers');
    }
    let body = source.slice(begin, end).trim();
    if (!body.includes('fn floorFilmRayIntersect')) {
      throw new TypeError('floor film reader source missing floorFilmRayIntersect');
    }
    if (/@compute\b/.test(body) || /\bfloorFilmRayProbe\b/.test(body) || /\bfloorFilmRayIn\b/.test(body)) {
      throw new TypeError('floor film embedded reader must omit compute probe bindings');
    }
    if (sceneCurrentAdmission) {
      // Scene path only: CURRENT=0 → coherent empty (0), never FILM_INVALID.
      // Live packet / retained mass stay on GPU; optics must not draw stale cells.
      const marker = 'fn ffRayAuthenticate() -> u32 {';
      const idx = body.indexOf(marker);
      if (idx < 0) {
        throw new TypeError('floor film scene admission requires ffRayAuthenticate');
      }
      body = `${body.slice(0, idx)}${marker}
  // GPU-only scene CURRENT admission (deposit-field status binding 5).
  if (arrayLength(&floorFilmFieldStatus) < 8u) { return 0u; }
  if (floorFilmFieldStatus[7] != 1u) { return 0u; }
${body.slice(idx + marker.length)}`;
    }
    return body;
  }

  function createGlassLiquidViewWGSL({
    floorY = -.01,
    surfaceModel,
    sparseRangePruning = true,
    analyticCaps = false,
    capReaderSource,
    floorFilmOptics = false,
    floorFilmReaderSource,
    floorFilmPhysicalFirstHit = false,
    floorFilmSceneAdmission = false,
  } = {}) {
    if (typeof sparseRangePruning !== 'boolean') throw new TypeError('sparseRangePruning must be boolean');
    if (!Number.isFinite(floorY) || Math.abs(floorY) > 4096) throw new RangeError('glass view floor must be solver-local');
    const model = surfaceModel === undefined ? 'density' : surfaceModel;
    if (model !== 'density' && model !== 'sparse-geometric') {
      throw new RangeError('glass view surfaceModel must be density or sparse-geometric');
    }
    const sparse = model === 'sparse-geometric';
    if(typeof analyticCaps!=='boolean')throw new TypeError('analyticCaps must be boolean');
    if(analyticCaps&&(!sparse||typeof capReaderSource!=='string'||!capReaderSource.trim()))throw new TypeError('analytic caps require sparse model and shared cap reader source');
    if (typeof floorFilmOptics !== 'boolean') throw new TypeError('floorFilmOptics must be boolean');
    if (typeof floorFilmPhysicalFirstHit !== 'boolean') throw new TypeError('floorFilmPhysicalFirstHit must be boolean');
    if (typeof floorFilmSceneAdmission !== 'boolean') throw new TypeError('floorFilmSceneAdmission must be boolean');
    if (floorFilmPhysicalFirstHit && !floorFilmOptics) {
      throw new TypeError('floorFilmPhysicalFirstHit requires floorFilmOptics');
    }
    if (floorFilmSceneAdmission && !floorFilmOptics) {
      throw new TypeError('floorFilmSceneAdmission requires floorFilmOptics');
    }
    if (floorFilmOptics && (!analyticCaps || !sparse)) {
      throw new TypeError('floor film optics require sparse-geometric analytic caps');
    }
    // RHI bind (createGlassLiquidView): QA uses a privately branded still-leased
    // accepted snapshot (+ 32B joint renderStatus). Scene opt-in binds the private
    // GPU deposit-field live packet at binding 4 plus field-status CURRENT at
    // binding 5 (seeded empty until publish; CURRENT=0 ⇒ coherent empty optics).
    // This WGSL embed alone is not gameplay activation.
    const floorFilmReader = floorFilmOptics
      ? extractFloorFilmReaderSource(floorFilmReaderSource, {
        sceneCurrentAdmission: floorFilmSceneAdmission,
      })
      : null;
    const floorLiteral = String(Math.fround(floorY));
    const chunks = window.EngineShaderChunks && window.EngineShaderChunks.webgpuRay;
    const createLiquid = chunks && chunks.createRayLiquidWGSL;
    const createSparse = chunks && chunks.createRayLiquidSparseWGSL;
    if (typeof createLiquid !== 'function') {
      throw new Error('createGlassLiquidViewWGSL requires createRayLiquidWGSL');
    }
    if (sparse && typeof createSparse !== 'function') {
      throw new Error('createGlassLiquidViewWGSL sparse-geometric requires createRayLiquidSparseWGSL');
    }

    const hdrRead = sparse ? 'sparseReadHeader' : 'liquidReadHeader';
    const intersectAfter = sparse ? 'sparseLiquidFieldIntersectAfter' : 'liquidFieldIntersectAfter';
    const sideOnIso = analyticCaps ? 'glvCapUnionSide' : sparse ? 'sparseLiquidSideOnIso' : 'liquidSideOnIso';
    const fieldDisabled = sparse ? 'false' : 'hdr.disabled != 0u';
    const classifyEnabled = sparse ? 'hdr.ok != 0u' : 'hdr.ok != 0u && hdr.disabled == 0u';

    const bindings = `
// Glass-liquid inspection view: group0 binding0 = 80B camera/vessel uniform,
// binding1 = liquidField RO (${sparse
    ? 'sparse v3 integer header; pose at vec4 4..6'
    : 'header + scalars + pose at 4..6 when hdr1.z==1'}).
struct GlvUniforms {
  eyeTanHalf: vec4f,
  rightAspect: vec4f,
  upExposure: vec4f,
  forwardOptions: vec4f,
  vesselDims: vec4f,
}

@group(0) @binding(0) var<uniform> glvU: GlvUniforms;
@group(0) @binding(1) var<storage, read> liquidField: array<vec4f>;
${sparse ? `@group(0) @binding(2) var<storage, read> liquidStatus: array<u32>;

fn sparsePublicationAdmitted() -> bool {
  if (arrayLength(&liquidStatus) < 4u) { return false; }
  if (liquidStatus[0] != 0u) { return false; }
  if (arrayLength(&liquidField) < 8u) { return false; }
  let h0 = bitcast<vec4u>(liquidField[0]);
  let h3 = bitcast<vec4u>(liquidField[3]);
  if (h0.x != 3u) { return false; }
  return liquidStatus[1] == h0.z && liquidStatus[2] == h0.y && liquidStatus[3] == h3.x;
}
` : ''}${floorFilmOptics ? `
@group(0) @binding(4) var<storage, read> floorFilmPacket: array<u32>;
` : ''}${floorFilmSceneAdmission ? `
@group(0) @binding(5) var<storage, read> floorFilmFieldStatus: array<u32>;
` : ''}
`;

    const glvSampleScalarWgsl = sparse ? `
fn glvSampleScalar(p: vec3f) -> GlvScalarSample {
  if (!glvFinite3(p)) { return GlvScalarSample(0.0, 0u, 0u); }
  let hdr = sparseReadHeader();
  if (hdr.ok == 0u) { return GlvScalarSample(0.0, 0u, 0u); }
  let sampled = sparseLiquidSample(p);
  if (sampled.y != 1.0) { return GlvScalarSample(0.0, 0u, 0u); }
  let tileIndex = sparseLookupTile(hdr, p);
  if (tileIndex == -2) { return GlvScalarSample(0.0, 0u, 0u); }
${analyticCaps?`  let cap = glvCapSample(p);
  if (cap.y != 1.0) { return GlvScalarSample(0.0, 0u, 0u); }
  return GlvScalarSample(max(sampled.x,cap.x),1u,select(0u,1u,tileIndex>=0||cap.z==1.0));`:`  if (tileIndex < 0) { return GlvScalarSample(sampled.x, 1u, 0u); }
  return GlvScalarSample(sampled.x, 1u, 1u);`}
}
` : `
fn glvSampleScalar(p: vec3f) -> GlvScalarSample {
  let hdr = liquidReadHeader();
  if (hdr.ok == 0u || !glvFinite3(p)) { return GlvScalarSample(0.0, 0u, 0u); }
  if (hdr.disabled != 0u) { return GlvScalarSample(0.0, 1u, 0u); }
  let bmax = vec3f(
    liquidNodeCoord(hdr.gridMin.x, hdr.step.x, i32(hdr.nx) - 1),
    liquidNodeCoord(hdr.gridMin.y, hdr.step.y, i32(hdr.ny) - 1),
    liquidNodeCoord(hdr.gridMin.z, hdr.step.z, i32(hdr.nz) - 1)
  );
  if (any(p < hdr.gridMin) || any(p > bmax)) {
    return GlvScalarSample(0.0, 1u, 0u);
  }
  let cellsX = i32(hdr.nx) - 1;
  let cellsY = i32(hdr.ny) - 1;
  let cellsZ = i32(hdr.nz) - 1;
  let ix = liquidCellIndexAt(p.x, hdr.gridMin.x, hdr.step.x, cellsX);
  let iy = liquidCellIndexAt(p.y, hdr.gridMin.y, hdr.step.y, cellsY);
  let iz = liquidCellIndexAt(p.z, hdr.gridMin.z, hdr.step.z, cellsZ);
  var dens: array<f32, 8>;
  if (!liquidCornerDensities(ix, iy, iz, hdr.nx, hdr.ny, hdr.nz, &dens)) {
    return GlvScalarSample(0.0, 0u, 0u);
  }
  let x0 = liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix);
  let x1 = liquidNodeCoord(hdr.gridMin.x, hdr.step.x, ix + 1);
  let y0 = liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy);
  let y1 = liquidNodeCoord(hdr.gridMin.y, hdr.step.y, iy + 1);
  let z0 = liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz);
  let z1 = liquidNodeCoord(hdr.gridMin.z, hdr.step.z, iz + 1);
  let wx = x1 - x0;
  let wy = y1 - y0;
  let wz = z1 - z0;
  if (!(wx > 0.0 && wy > 0.0 && wz > 0.0)) {
    return GlvScalarSample(0.0, 0u, 0u);
  }
  let u = clamp((p.x - x0) / wx, 0.0, 1.0);
  let v = clamp((p.y - y0) / wy, 0.0, 1.0);
  let w = clamp((p.z - z0) / wz, 0.0, 1.0);
  var value = 0.0;
  for (var z = 0u; z < 2u; z = z + 1u) {
    for (var y = 0u; y < 2u; y = y + 1u) {
      for (var x = 0u; x < 2u; x = x + 1u) {
        let wu = select(1.0 - u, u, x == 1u);
        let wv = select(1.0 - v, v, y == 1u);
        let ww = select(1.0 - w, w, z == 1u);
        value = value + dens[z * 4u + y * 2u + x] * wu * wv * ww;
      }
    }
  }
  if (!glvFinite(value)) { return GlvScalarSample(0.0, 0u, 0u); }
  return GlvScalarSample(value, 1u, 1u);
}
`;

    const glvReadPoseWgsl = sparse ? `
fn glvReadPose() -> GlvPose {
  var out: GlvPose;
  out.pos = vec3f(0.0);
  out.quat = vec4f(0.0, 0.0, 0.0, 1.0);
  out.ok = 0u;
  let hdr = sparseReadHeader();
  if (hdr.ok == 0u) { return out; }
  let pos4 = liquidField[4];
  let quat = liquidField[5];
  let clock = liquidField[6];
  if (!glvFinite4(pos4) || !glvFinite4(quat) || !glvFinite4(clock)) {
    return out;
  }
  out.pos = pos4.xyz;
  out.quat = glvQuatNormalize(quat);
  if (!(length(out.quat) > 0.0)) { return out; }
  out.ok = 1u;
  return out;
}
` : `
fn glvReadPose() -> GlvPose {
  var out: GlvPose;
  out.pos = vec3f(0.0);
  out.quat = vec4f(0.0, 0.0, 0.0, 1.0);
  out.ok = 0u;
  let len = arrayLength(&liquidField);
  let hdr = liquidReadHeader();
  if (hdr.ok == 0u || hdr.disabled != 0u) { return out; }
  if (len < LIQUID_HDR_VEC4) {
    return out;
  }
  let h0 = liquidField[0];
  let h1 = liquidField[1];
  if (!glvFinite4(h0) || !glvFinite4(h1)) {
    return out;
  }
  // Require enabled published field with pose metadata flag hdr1.z == 1.
  if ((h0.x != 1.0 && h0.x != 2.0) || h0.y != 1.0 || h1.z != 1.0) {
    return out;
  }
  if (len < 7u) {
    return out;
  }
  let pos4 = liquidField[4];
  let quat = liquidField[5];
  let clock = liquidField[6];
  if (!glvFinite4(pos4) || !glvFinite4(quat) || !glvFinite4(clock)) {
    return out;
  }
  if (any(abs(pos4.xyz) > vec3f(LIQUID_MAX_LOCAL))) {
    return out;
  }
  let qn = glvQuatNormalize(quat);
  if (!(length(qn) > 0.0) || abs(length(quat) - 1.0) > 1.0e-3) {
    return out;
  }
  if (!(clock.x + clock.y >= 0.0) || !glvFinite(clock.x + clock.y)) {
    return out;
  }
  out.pos = pos4.xyz;
  out.quat = qn;
  out.ok = 1u;
  return out;
}
`;

    const glvOutsideWgsl = sparse ? `
fn glvOutsideDensityMedium(p: vec3f, direction: vec3f) -> u32 {
  let hdr = sparseReadHeader();
  if (hdr.ok == 0u) { return 3u; }
  let sample = glvSampleScalar(p);
  if (sample.valid == 0u) { return 3u; }
  if (sample.inDomain == 0u) { return GLV_MED_AIR; }
  if (sample.value == hdr.iso) {
    let side = ${sideOnIso}(p, direction);
    if (side < 0) { return 3u; }
    return select(GLV_MED_AIR, GLV_MED_WATER, side == 1);
  }
  return select(GLV_MED_AIR, GLV_MED_WATER, sample.value > hdr.iso);
}
` : `
fn glvOutsideDensityMedium(p: vec3f, direction: vec3f) -> u32 {
  let hdr = liquidReadHeader();
  if (hdr.ok == 0u) { return 3u; }
  if (hdr.disabled != 0u) { return GLV_MED_AIR; }
  let bmax = vec3f(liquidNodeCoord(hdr.gridMin.x, hdr.step.x, i32(hdr.nx)-1),
    liquidNodeCoord(hdr.gridMin.y, hdr.step.y, i32(hdr.ny)-1),
    liquidNodeCoord(hdr.gridMin.z, hdr.step.z, i32(hdr.nz)-1));
  if (any((p <= hdr.gridMin) & (direction < vec3f(0.0)))
    || any((p >= bmax) & (direction > vec3f(0.0)))) { return GLV_MED_AIR; }
  let sample = glvSampleScalar(p);
  if (sample.valid == 0u) { return 3u; }
  if (sample.inDomain == 0u) { return GLV_MED_AIR; }
  if (sample.value == hdr.iso) {
    let side = liquidSideOnIso(p, direction);
    if (side < 0) { return 3u; }
    return select(GLV_MED_AIR, GLV_MED_WATER, side == 1);
  }
  return select(GLV_MED_AIR, GLV_MED_WATER, sample.value > hdr.iso);
}
`;

    // View body follows createRayLiquidWGSL() so liquid* helpers are declared first.
    const viewBody = `
const GLV_BIAS: f32 = 1.0e-4;
const GLV_MEDIUM_BIAS: f32 = 1.0e-5;
const GLV_HIT_BIAS: f32 = 0.0;
const GLV_IOR_AIR: f32 = 1.0;
const GLV_IOR_WATER: f32 = 1.333;
const GLV_IOR_GLASS: f32 = 1.5;
const GLV_ABS_WATER: vec3f = vec3f(0.2, 0.06, 0.03);
const GLV_ABS_GLASS: vec3f = vec3f(0.02, 0.008, 0.004);
const GLV_MAX_RAYS: u32 = 32u;
const GLV_MAX_DEPTH: u32 = 8u;
const GLV_MAX_EVENTS: u32 = 32u;
const GLV_FLOOR_Y: f32 = ${floorLiteral.includes('.') || /e/i.test(floorLiteral) ? floorLiteral : `${floorLiteral}.0`};
const GLV_WALL_Z: f32 = -0.25;
const GLV_SCENE_EXT: f32 = 0.55;
// Inspection backdrop: warm dark beige with thin rare low-contrast stripes.
const GLV_STRIPE_PERIOD: f32 = 0.22;
const GLV_STRIPE_WIDTH: f32 = 0.008;
const GLV_MED_AIR: u32 = 0u;
const GLV_MED_WATER: u32 = 1u;
const GLV_MED_GLASS: u32 = 2u;
const GLV_SURF_NONE: u32 = 0u;
const GLV_SURF_GLASS: u32 = 1u;
const GLV_SURF_WATER: u32 = 2u;
const GLV_SURF_FLOOR: u32 = 3u;
const GLV_SURF_WALL: u32 = 4u;
const GLV_DIAG_NONE: u32 = 0u;
const GLV_DIAG_CAM: u32 = 1u;
const GLV_DIAG_FIELD: u32 = 2u;
const GLV_DIAG_POSE: u32 = 3u;
const GLV_DIAG_DIMS: u32 = 4u;
const GLV_DIAG_LIQUID_INVALID: u32 = 5u;
const GLV_DIAG_LIQUID_EXHAUST: u32 = 6u;
${floorFilmOptics?`const GLV_FILM_FEATURE: u32 = 0xfff0u;
const GLV_DIAG_FILM_INVALID: u32 = 17u;
const GLV_DIAG_FILM_AMBIGUOUS: u32 = 18u;
const GLV_DIAG_FILM_EXHAUST: u32 = 19u;
const GLV_DIAG_FILM_UNSUPPORTED: u32 = 20u;
const GLV_DIAG_FILM_RACE: u32 = 21u;
`:''}
struct GlvPose {
  pos: vec3f,
  quat: vec4f,
  ok: u32,
}

struct GlvHit {
  t: f32,
  normal: vec3f,
  kind: u32,
  feature: u32,
  waterBefore: u32,
  waterAfter: u32,
}

struct GlvPath {
  ro: vec3f,
  rd: vec3f,
  weight: vec3f,
  depth: u32,
  originFeature: u32,
  rayMin: f32,
  originWater: bool,
${analyticCaps?'  originNormal: vec3f,\n  medium: u32,':''}
}

struct GlvMedia {
  before: u32,
  after: u32,
  attenuation: vec3f,
}

struct GlvDielectric {
  fresnel: f32,
  reflection: vec3f,
  transmission: vec3f,
}

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}

fn glvFinite3(v: vec3f) -> bool {
  return all(v == v) && all(abs(v) < vec3f(1.0e30));
}

fn glvFinite(v: f32) -> bool {
  return v == v && abs(v) < 1.0e30;
}

fn glvFinite4(v: vec4f) -> bool {
  return all(v == v) && all(abs(v) < vec4f(1.0e30));
}

fn glvNormalizeSafe(v: vec3f) -> vec3f {
  let len2 = dot(v, v);
  if (!(len2 > 1.0e-30) || !glvFinite(len2)) {
    return vec3f(0.0, 1.0, 0.0);
  }
  return v * inverseSqrt(len2);
}

fn glvQuatNormalize(q: vec4f) -> vec4f {
  let n = length(q);
  if (!(n > 1.0e-12) || !glvFinite(n)) {
    return vec4f(0.0);
  }
  return q / n;
}

fn glvRotate(q: vec4f, v: vec3f) -> vec3f {
  let t = 2.0 * cross(q.xyz, v);
  return v + q.w * t + cross(q.xyz, t);
}

fn glvRotateInv(q: vec4f, v: vec3f) -> vec3f {
  return glvRotate(vec4f(-q.xyz, q.w), v);
}

fn glvDimsOk(d: vec4f) -> bool {
  return glvFinite4(d)
    && d.x > 0.0
    && d.y > d.x
    && d.z > 0.0
    && d.w > 0.0
    && d.w < d.z
    && (d.y - d.x) > GLV_MEDIUM_BIAS * 2.0;
}

fn glvDiagColor(code: u32) -> vec3f {
${analyticCaps?`  if(code==7u){return vec3f(0.1,1.0,0.1);}
  if(code==8u){return vec3f(0.1,0.1,1.0);}
  if(code==9u){return vec3f(1.0,1.0,0.1);}
  if(code==10u){return vec3f(0.8,0.1,1.0);}
  if(code==11u){return vec3f(0.35,1.0,0.75);}
  if(code==12u){return vec3f(0.4,0.3,1.0);}
  if(code==13u){return vec3f(1.0,0.4,0.7);}
  if(code==14u){return vec3f(0.7,0.8,0.15);}
  if(code==15u){return vec3f(0.2,0.55,0.25);}
  if(code==16u){return vec3f(0.55,0.2,0.25);}${floorFilmOptics?`
  if(code==17u){return vec3f(0.95,0.55,0.15);}
  if(code==18u){return vec3f(0.85,0.15,0.45);}
  if(code==19u){return vec3f(0.2,0.85,0.65);}
  if(code==20u){return vec3f(0.65,0.65,0.2);}
  if(code==21u){return vec3f(0.45,0.15,0.85);}`:''}`:''}
  if (code == GLV_DIAG_CAM) { return vec3f(1.0, 0.15, 0.55); }
  if (code == GLV_DIAG_FIELD) { return vec3f(1.0, 0.45, 0.05); }
  if (code == GLV_DIAG_POSE) { return vec3f(1.0, 0.85, 0.1); }
  if (code == GLV_DIAG_DIMS) { return vec3f(0.85, 0.2, 1.0); }
  if (code == GLV_DIAG_LIQUID_INVALID) { return vec3f(1.0, 0.2, 0.2); }
  if (code == GLV_DIAG_LIQUID_EXHAUST) { return vec3f(0.15, 0.75, 1.0); }
  return vec3f(1.0, 0.0, 1.0);
}

fn glvLinearToSrgb(linearIn: vec3f) -> vec3f {
  let c = max(linearIn, vec3f(0.0));
  let lo = c * 12.92;
  let hi = 1.055 * pow(c, vec3f(1.0 / 2.4)) - vec3f(0.055);
  return select(hi, lo, c <= vec3f(0.0031308));
}

fn glvIor(medium: u32) -> f32 {
  if (medium == GLV_MED_WATER) { return GLV_IOR_WATER; }
  if (medium == GLV_MED_GLASS) { return GLV_IOR_GLASS; }
  return GLV_IOR_AIR;
}

fn glvAbsCoeff(medium: u32) -> vec3f {
  if (medium == GLV_MED_WATER) { return GLV_ABS_WATER; }
  if (medium == GLV_MED_GLASS) { return GLV_ABS_GLASS; }
  return vec3f(0.0);
}

fn glvBeer(medium: u32, dist: f32) -> vec3f {
  let d = max(dist, 0.0);
  if (medium == GLV_MED_AIR || !(d > 0.0)) {
    return vec3f(1.0);
  }
  return exp(-glvAbsCoeff(medium) * d);
}

fn glvGlassContainsLocal(p: vec3f, dims: vec4f) -> bool {
  let rin = dims.x;
  let rout = dims.y;
  let height = dims.z;
  let bottom = dims.w;
  let r = length(vec2f(p.x, p.z));
  let inBottom = p.y >= 0.0 && p.y <= bottom && r <= rout;
  let inWall = p.y >= bottom && p.y <= height && r >= rin && r <= rout;
  return inBottom || inWall;
}

struct GlvScalarSample {
  value: f32,
  valid: u32,
  inDomain: u32,
}

${glvSampleScalarWgsl}

fn glvClassify(pWorld: vec3f, pose: GlvPose, dims: vec4f) -> u32 {
  let pLocal = glvRotateInv(pose.quat, pWorld - pose.pos);
  if (glvGlassContainsLocal(pLocal, dims)) {
    return GLV_MED_GLASS;
  }
  let sample = glvSampleScalar(pWorld);
  if (sample.valid == 0u) { return 3u; }
  if (sample.inDomain == 0u) { return GLV_MED_AIR; }
  let hdr = ${hdrRead}();
  if (${classifyEnabled} && sample.value >= hdr.iso) {
    return GLV_MED_WATER;
  }
  return GLV_MED_AIR;
}

fn glvConsiderHit(best: ptr<function, GlvHit>, t: f32, n: vec3f, kind: u32) {
  if (t > GLV_HIT_BIAS && t < (*best).t && glvFinite(t) && glvFinite3(n)) {
    (*best).t = t;
    (*best).normal = n;
    (*best).kind = kind;
    (*best).feature = 0u;
  }
}

fn glvConsiderGlassHit(best: ptr<function, GlvHit>, t: f32, n: vec3f, feature: u32, ignored: u32) {
  // Only suppress the numerical re-hit of the originating feature. Other
  // boundaries, and the far root of this same cylinder, remain eligible.
  if (feature == ignored) { return; }
  if (t > 0.0 && t < (*best).t && glvFinite(t) && glvFinite3(n)) {
    (*best).t = t;
    (*best).normal = n;
    (*best).kind = GLV_SURF_GLASS;
    (*best).feature = feature;
  }
}

fn glvIntersectCylinderY(
  ro: vec3f,
  rd: vec3f,
  radius: f32,
  y0: f32,
  y1: f32,
  outwardSign: f32,
  best: ptr<function, GlvHit>,
  feature: u32,
  ignored: u32
) {
  let a = rd.x * rd.x + rd.z * rd.z;
  if (!(a > 1.0e-30)) {
    return;
  }
  let projection = ro.x * rd.x + ro.z * rd.z;
  let perpendicular = ro.x * rd.z - ro.z * rd.x;
  // Distance-to-line discriminant avoids subtracting the much larger
  // along-ray terms when the glass chord is only a few micrometers long.
  let radial = sqrt(a) * radius;
  let lateral = abs(perpendicular);
  let disc = (radial - lateral) * (radial + lateral);
  if (!(disc >= 0.0) && ignored != feature) {
    return;
  }
  let s = sqrt(max(disc, 0.0));
  let t0 = select((-projection - s) / a, 0.0, ignored == feature);
  let t1 = select((-projection + s) / a, -2.0 * projection / a, ignored == feature);
  // Known cylinder-boundary provenance preserves c=0, rather than
  // rediscovering an artificial grazing self-root from rounded coordinates.
  let selfIndex = select(0u, 1u, abs(t1) < abs(t0));
  for (var i = 0u; i < 2u; i = i + 1u) {
    let t = select(t0, t1, i == 1u);
    if (!(t > GLV_HIT_BIAS)) { continue; }
    let p = ro + rd * t;
    if (p.y < y0 || p.y > y1) { continue; }
    var n = vec3f(p.x / radius, 0.0, p.z / radius);
    let n2 = dot(n, n);
    if (!(n2 > 0.0)) { continue; }
    n = n * inverseSqrt(n2) * outwardSign;
    glvConsiderGlassHit(best, t, n, feature, select(0u, ignored, i == selfIndex));
  }
}

fn glvIntersectGlassLocalAfter(ro: vec3f, rd: vec3f, dims: vec4f, ignored: u32) -> GlvHit {
  var best: GlvHit;
  best.t = 1.0e30;
  best.normal = vec3f(0.0, 1.0, 0.0);
  best.kind = GLV_SURF_NONE;
  let rin = dims.x;
  let rout = dims.y;
  let height = dims.z;
  let bottom = dims.w;

  // Outer radial wall y in [0, height], outward.
  glvIntersectCylinderY(ro, rd, rout, 0.0, height, 1.0, &best, 1u, ignored);
  // Inner radial wall y in [bottom, height], inward.
  glvIntersectCylinderY(ro, rd, rin, bottom, height, -1.0, &best, 2u, ignored);

  // External bottom plane y=0, disk r<=outer, outward -Y.
  if (abs(rd.y) > 1.0e-30) {
    let t = (0.0 - ro.y) / rd.y;
    if (t > GLV_HIT_BIAS) {
      let p = ro + rd * t;
      if (length(vec2f(p.x, p.z)) <= rout) {
        glvConsiderGlassHit(&best, t, vec3f(0.0, -1.0, 0.0), 3u, ignored);
      }
    }
  }
  // Internal bottom plane y=bottom, disk r<=inner, outward +Y.
  if (abs(rd.y) > 1.0e-30) {
    let t = (bottom - ro.y) / rd.y;
    if (t > GLV_HIT_BIAS) {
      let p = ro + rd * t;
      if (length(vec2f(p.x, p.z)) <= rin) {
        glvConsiderGlassHit(&best, t, vec3f(0.0, 1.0, 0.0), 4u, ignored);
      }
    }
  }
  // Top rim annulus y=height, rin..rout, outward +Y.
  if (abs(rd.y) > 1.0e-30) {
    let t = (height - ro.y) / rd.y;
    if (t > GLV_HIT_BIAS) {
      let p = ro + rd * t;
      let r = length(vec2f(p.x, p.z));
      if (r >= rin && r <= rout) {
        glvConsiderGlassHit(&best, t, vec3f(0.0, 1.0, 0.0), 5u, ignored);
      }
    }
  }
  return best;
}

fn glvIntersectGlassLocal(ro: vec3f, rd: vec3f, dims: vec4f) -> GlvHit {
  return glvIntersectGlassLocalAfter(ro, rd, dims, 0u);
}

fn glvGlassAdvance(p: vec3f, dir: vec3f, pose: GlvPose, dims: vec4f, feature: u32, requested: f32) -> f32 {
  let next = glvIntersectGlassLocalAfter(glvRotateInv(pose.quat, p - pose.pos), glvRotateInv(pose.quat, dir), dims, feature);
  if (next.kind == GLV_SURF_GLASS) { return min(requested, next.t * 0.25); }
  return requested;
}

fn glvIntersectGlassWorld(ro: vec3f, rd: vec3f, pose: GlvPose, dims: vec4f) -> GlvHit {
  return glvIntersectGlassWorldAfter(ro, rd, pose, dims, 0u);
}

fn glvIntersectGlassWorldAfter(ro: vec3f, rd: vec3f, pose: GlvPose, dims: vec4f, ignored: u32) -> GlvHit {
  let roL = glvRotateInv(pose.quat, ro - pose.pos);
  let rdL = glvRotateInv(pose.quat, rd);
  let localHit = glvIntersectGlassLocalAfter(roL, rdL, dims, ignored);
  var out: GlvHit;
  out.t = localHit.t;
  out.kind = localHit.kind;
  out.feature = localHit.feature;
  out.normal = glvNormalizeSafe(glvRotate(pose.quat, localHit.normal));
  return out;
}

fn glvIntersectFloor(ro: vec3f, rd: vec3f) -> GlvHit {
  var hit: GlvHit;
  hit.t = 1.0e30;
  hit.normal = vec3f(0.0, 1.0, 0.0);
  hit.kind = GLV_SURF_NONE;
  if (abs(rd.y) > 1.0e-30) {
    let t = (GLV_FLOOR_Y - ro.y) / rd.y;
    if (t > GLV_HIT_BIAS) {
      hit.t = t;
      hit.normal = vec3f(0.0, 1.0, 0.0);
      hit.kind = GLV_SURF_FLOOR;
    }
  }
  return hit;
}

fn glvIntersectBackWall(ro: vec3f, rd: vec3f) -> GlvHit {
  var hit: GlvHit;
  hit.t = 1.0e30;
  hit.normal = vec3f(0.0, 0.0, 1.0);
  hit.kind = GLV_SURF_NONE;
  if (abs(rd.z) > 1.0e-30) {
    let t = (GLV_WALL_Z - ro.z) / rd.z;
    if (t > GLV_HIT_BIAS) {
      let p = ro + rd * t;
      if (abs(p.x) <= GLV_SCENE_EXT && p.y >= GLV_FLOOR_Y && p.y <= 0.45) {
        hit.t = t;
        hit.normal = vec3f(0.0, 0.0, 1.0);
        hit.kind = GLV_SURF_WALL;
      }
    }
  }
  return hit;
}

fn glvSoftbox(n: vec3f, rd: vec3f, albedo: vec3f) -> vec3f {
  let nn = glvNormalizeSafe(n);
  let view = glvNormalizeSafe(-rd);
  let l0 = glvNormalizeSafe(vec3f(0.25, 0.95, 0.35));
  let l1 = glvNormalizeSafe(vec3f(-0.55, 0.75, 0.2));
  let l2 = glvNormalizeSafe(vec3f(0.1, 0.4, 0.9));
  let diff0 = max(dot(nn, l0), 0.0);
  let diff1 = max(dot(nn, l1), 0.0) * 0.55;
  let diff2 = max(dot(nn, l2), 0.0) * 0.35;
  let wrap = 0.18 + 0.22 * max(dot(nn, vec3f(0.0, 1.0, 0.0)), 0.0);
  let spec = pow(max(dot(reflect(-l0, nn), view), 0.0), 48.0) * 0.08;
  let radiance = albedo * (vec3f(1.15, 1.1, 1.05) * diff0
    + vec3f(0.55, 0.62, 0.75) * diff1
    + vec3f(0.35, 0.4, 0.55) * diff2
    + vec3f(wrap))
    + vec3f(spec);
  return max(radiance, vec3f(0.0));
}

fn glvWarmStripe(u: f32) -> bool {
  let au = abs(u);
  let m = au - GLV_STRIPE_PERIOD * floor(au / GLV_STRIPE_PERIOD);
  return m < GLV_STRIPE_WIDTH;
}

fn glvFloorAlbedo(p: vec3f) -> vec3f {
  // Rich warm dark beige / slight orange; thin rare low-contrast stripes.
  let base = vec3f(0.36, 0.27, 0.18);
  let stripe = vec3f(0.42, 0.32, 0.22);
  return select(base, stripe, glvWarmStripe(p.x) || glvWarmStripe(p.z));
}

fn glvWallAlbedo(p: vec3f) -> vec3f {
  let base = vec3f(0.40, 0.30, 0.20);
  let stripe = vec3f(0.46, 0.35, 0.24);
  return select(base, stripe, glvWarmStripe(p.x));
}

// Preview-only fallback when the bounded branch stack / event budget is cut.
// Not a claim of physical path-trace convergence.
fn glvPreviewEnv(rd: vec3f) -> vec3f {
  let d = glvNormalizeSafe(rd);
  let t = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
  let ground = vec3f(0.26, 0.18, 0.11);
  let zenith = vec3f(0.48, 0.36, 0.26);
  let horizon = vec3f(0.58, 0.42, 0.28);
  let sky = mix(horizon, zenith, t);
  return mix(ground, sky, smoothstep(-0.15, 0.05, d.y)) * 0.65;
}

fn glvShadeOpaque(kind: u32, p: vec3f, n: vec3f, rd: vec3f) -> vec3f {
  if (kind == GLV_SURF_FLOOR) {
    return glvSoftbox(n, rd, glvFloorAlbedo(p));
  }
  if (kind == GLV_SURF_WALL) {
    return glvSoftbox(n, rd, glvWallAlbedo(p));
  }
  return glvPreviewEnv(rd);
}

fn glvFresnelDielectric(cosIIn: f32, n1: f32, n2: f32) -> f32 {
  if (n1 == n2) { return 0.0; }
  var cosI = clamp(cosIIn, 0.0, 1.0);
  let eta = n1 / max(n2, 1.0e-6);
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  if (sinT2 >= 1.0) {
    return 1.0;
  }
  let cosT = sqrt(max(0.0, 1.0 - sinT2));
  let rs = (n1 * cosI - n2 * cosT) / max(n1 * cosI + n2 * cosT, 1.0e-6);
  let rp = (n2 * cosI - n1 * cosT) / max(n2 * cosI + n1 * cosT, 1.0e-6);
  return clamp(0.5 * (rs * rs + rp * rp), 0.0, 1.0);
}

fn glvRefract(rd: vec3f, n: vec3f, n1: f32, n2: f32) -> vec3f {
  if (n1 == n2) { return rd; }
  let eta = n1 / max(n2, 1.0e-6);
  let cosI = clamp(-dot(rd, n), 0.0, 1.0);
  let sinT2 = eta * eta * (1.0 - cosI * cosI);
  if (sinT2 >= 1.0) {
    return vec3f(0.0);
  }
  let cosT = sqrt(max(0.0, 1.0 - sinT2));
  return glvNormalizeSafe(eta * rd + (eta * cosI - cosT) * n);
}

${glvReadPoseWgsl}

fn glvNearestScene(
  ro: vec3f,
  rd: vec3f,
  pose: GlvPose,
  dims: vec4f,
  originFeature: u32,
  rayMin: f32,
  originWater: bool,
${analyticCaps?'  originNormal: vec3f,':''}
  diag: ptr<function, u32>
) -> GlvHit {
  var best: GlvHit;
  best.t = 1.0e30;
  best.normal = vec3f(0.0, 1.0, 0.0);
  best.kind = GLV_SURF_NONE;

  let glass = glvIntersectGlassWorldAfter(ro, rd, pose, dims, originFeature);
  if (glass.kind != GLV_SURF_NONE && glass.t > rayMin) {
    glvConsiderHit(&best, glass.t, glass.normal, glass.kind);
    if (best.t == glass.t) { best.feature = glass.feature; }
  }

  let floorHit = glvIntersectFloor(ro, rd);
  if (floorHit.kind != GLV_SURF_NONE && floorHit.t > rayMin) {
    glvConsiderHit(&best, floorHit.t, floorHit.normal, floorHit.kind);
  }

  let wallHit = glvIntersectBackWall(ro, rd);
  if (wallHit.kind != GLV_SURF_NONE && wallHit.t > rayMin) {
    glvConsiderHit(&best, wallHit.t, wallHit.normal, wallHit.kind);
  }

  let tMax = min(best.t, 1.0e4);
${analyticCaps?`  glvNearestCaps(ro,rd,rayMin,originFeature,originNormal,pose,dims,&best,diag);
  if (*diag != GLV_DIAG_NONE) { return best; }`:''}
${floorFilmOptics?`  // True nearest water-air film interface vs glass/floor/wall/caps/field.
  // Opaque floor remains a terminal (never a dielectric) via glvIntersectFloor.
  // Exact on-film relaunches nudge by HIT_BIAS; certified mass-cap-style
  // origin-side intervals are not claimed here.
  {
    var filmRo = ro;
    var filmMin = rayMin;
    var filmOffset = 0.0;
    if (originFeature == GLV_FILM_FEATURE) {
      filmRo = ro + rd * GLV_HIT_BIAS;
      filmMin = 0.0;
      filmOffset = GLV_HIT_BIAS;
    }
    let filmMax = min(best.t, 1.0e4) - filmOffset;
    if (!(filmMax > filmMin)) { /* no room for a film root */ }
    else {
      let film = floorFilmRayIntersect(filmRo, rd, filmMin, filmMax, 256u);
      if (film.valid == 0u) {
        if (film.reason == FF_RAY_REASON_EXHAUSTED) { *diag = GLV_DIAG_FILM_EXHAUST; }
        else if (film.reason == FF_RAY_REASON_AMBIGUOUS) { *diag = GLV_DIAG_FILM_AMBIGUOUS; }
        else if (film.reason == FF_RAY_REASON_UNSUPPORTED) { *diag = GLV_DIAG_FILM_UNSUPPORTED; }
        else { *diag = GLV_DIAG_FILM_INVALID; }
        return best;
      }
      if (film.hit != 0u) {
        let filmT = film.t + filmOffset;
        if (!(filmT > rayMin) || !glvFinite(filmT) || !glvFinite3(film.normal)) {
          *diag = GLV_DIAG_FILM_INVALID;
          return best;
        }
        if (best.kind != GLV_SURF_NONE && filmT == best.t) {
          *diag = GLV_DIAG_FILM_RACE;
          return best;
        }
        if (filmT < best.t) {
          let pFilm = ro + rd * filmT;
          if (glvGlassContainsLocal(glvRotateInv(pose.quat, pFilm - pose.pos), dims)) {
            *diag = GLV_DIAG_FILM_AMBIGUOUS;
            return best;
          }
          let outward = glvNormalizeSafe(film.normal);
          let alignment = dot(rd, outward);
          // Outward is water->air. Entering water when traveling against outward.
          var before = select(1u, 0u, alignment < 0.0);
          var after = 1u - before;
          if (abs(alignment) <= 32.0 * 1.1920929e-7) {
            *diag = GLV_DIAG_FILM_AMBIGUOUS;
            return best;
          }
          best.t = filmT;
          best.normal = outward;
          best.kind = GLV_SURF_WATER;
          best.feature = GLV_FILM_FEATURE;
          best.waterBefore = before;
          best.waterAfter = after;
        }
      }
    }
  }
`:''}
  var waterOrigin = ro;
  var waterOffset = 0.0;
  var waterMin = rayMin;
  var waterBoundary = originWater${analyticCaps?' && originFeature < GLV_CAP_FEATURE_BASE':''};
  for (var masked = 0u; masked < 32u; masked++) {
    let water = ${intersectAfter}(waterOrigin, rd, waterMin, tMax - waterOffset, ${sparse ? '65536u' : '256u'}, waterBoundary);
    if (water.valid == 0u) {
      *diag = select(${analyticCaps?'9u':'GLV_DIAG_LIQUID_INVALID'}, GLV_DIAG_LIQUID_EXHAUST, water.exhausted != 0u);
      return best;
    }
    let distance = waterOffset + water.t;
    if (water.t < 0.0 || distance >= best.t) { return best; }
    let p = waterOrigin + rd * water.t;
    // Reconstruction support can overlap the solid: that contour is not an
    // optical interface. It must not consume the transport event/depth budget.
    let maskedByGlass = glvGlassContainsLocal(glvRotateInv(pose.quat, p - pose.pos), dims);
    if (!maskedByGlass && distance > GLV_HIT_BIAS) {
      let alignment = dot(rd, water.normal);
      var before = select(1, 0, alignment < 0.0);
      var after = 1 - before;
      if (abs(alignment) <= 32.0 * 1.1920929e-7) {
        before = ${sideOnIso}(p, -rd);
        after = ${sideOnIso}(p, rd);
      }
      if (before < 0 || after < 0) { *diag = GLV_DIAG_LIQUID_INVALID; return best; }
      if (before != after) {
${floorFilmOptics?`        if (best.kind != GLV_SURF_NONE && distance == best.t) {
          *diag = GLV_DIAG_FILM_RACE;
          return best;
        }
`:''}        best.t = distance;
        best.normal = glvNormalizeSafe(water.normal);
        best.kind = GLV_SURF_WATER;
        best.feature = 0u;
        best.waterBefore = u32(before);
        best.waterAfter = u32(after);
        return best;
      }
    }
    waterOrigin = p;
    waterOffset = distance;
    waterMin = 0.0;
    waterBoundary = true;
    if (waterOffset >= tMax) { return best; }
  }
  *diag = GLV_DIAG_LIQUID_EXHAUST;
  return best;
}

fn glvBoundaryPoint(path: GlvPath, hit: GlvHit, pose: GlvPose, dims: vec4f) -> vec3f {
  let p = path.ro + path.rd * hit.t;
${analyticCaps?`  if(hit.kind==GLV_SURF_WATER&&hit.feature>=GLV_CAP_FEATURE_BASE){
    return glvCapBoundaryPoint(p,hit.feature,hit.normal);
  }`:''}
  if (hit.kind != GLV_SURF_GLASS || hit.feature < 3u) { return p; }
  var local = glvRotateInv(pose.quat, p - pose.pos);
  local.y = select(select(0.0, dims.w, hit.feature == 4u), dims.z, hit.feature == 5u);
  return pose.pos + glvRotate(pose.quat, local);
}

${glvOutsideWgsl}

fn glvMediaForHit(path: GlvPath, hit: GlvHit, pose: GlvPose, dims: vec4f) -> GlvMedia {
${analyticCaps?`  // Opaque terminals do not have a transmitted medium. The accepted path
  // already owns the incident medium; sampling beyond the floor is meaningless.
  if(hit.kind==GLV_SURF_FLOOR||hit.kind==GLV_SURF_WALL){
    return GlvMedia(path.medium,path.medium,glvBeer(path.medium,hit.t));
  }`:''}
  let p = glvBoundaryPoint(path, hit, pose, dims);
  if (hit.kind == GLV_SURF_WATER) {
    let before = hit.waterBefore;
    let after = hit.waterAfter;
    return GlvMedia(before, after, glvBeer(before, hit.t));
  }
  if (hit.kind == GLV_SURF_GLASS) {
    let entering = dot(path.rd, hit.normal) < 0.0;
${analyticCaps?`    // The incoming segment already owns its medium. A rounded point on the
    // shared glass/water boundary is not an independent incident-side oracle.
    if(entering){return GlvMedia(path.medium,GLV_MED_GLASS,glvBeer(path.medium,hit.t));}`:''}
    let outside = glvOutsideDensityMedium(p, select(path.rd, -path.rd, entering));
    let before = select(GLV_MED_GLASS, outside, entering);
    let after = select(outside, GLV_MED_GLASS, entering);
    return GlvMedia(before, after, glvBeer(before, hit.t));
  }
  let beforeP = p - path.rd * min(GLV_MEDIUM_BIAS, hit.t * 0.25);
  let afterP = p + path.rd * glvGlassAdvance(p, path.rd, pose, dims, hit.feature, GLV_MEDIUM_BIAS);
  let before = glvClassify(beforeP, pose, dims);
  return GlvMedia(before, glvClassify(afterP, pose, dims), glvBeer(before, hit.t));
}

fn glvDielectricForHit(rd: vec3f, geometricNormal: vec3f, media: GlvMedia) -> GlvDielectric {
  var n = glvNormalizeSafe(geometricNormal);
  if (dot(rd, n) > 0.0) { n = -n; }
  let n1 = glvIor(media.before);
  let n2 = glvIor(media.after);
  let fresnel = glvFresnelDielectric(clamp(-dot(rd, n), 0.0, 1.0), n1, n2);
  return GlvDielectric(fresnel, glvNormalizeSafe(reflect(rd, n)), glvRefract(rd, n, n1, n2));
}

fn glvContinuePath(path: GlvPath, hit: GlvHit, direction: vec3f, weight: vec3f, pose: GlvPose, dims: vec4f${analyticCaps?',medium:u32':''}) -> GlvPath {
  let p = glvBoundaryPoint(path, hit, pose, dims);
  return GlvPath(p, direction, weight, path.depth + 1u, hit.feature, 0.0, hit.kind == GLV_SURF_WATER${analyticCaps?',hit.normal,medium':''});
}

fn glvTrace(ro0: vec3f, rd0: vec3f, pose: GlvPose, dims: vec4f, diag: ptr<function, u32>) -> vec3f {
  var stack: array<GlvPath, 32>;
  var sp = 1u;
${analyticCaps?`  let initialLocal=glvRotateInv(pose.quat,ro0-pose.pos);
  var initialMedium=GLV_MED_GLASS;
${floorFilmOptics?`  var initialWater=false;
`:''}  if(!glvGlassContainsLocal(initialLocal,dims)){initialMedium=glvOutsideDensityMedium(ro0,rd0);}
  if(initialMedium>GLV_MED_GLASS){*diag=10u;return vec3f(0.0);}`:''}${floorFilmOptics?`
  {
    let filmCells = ffRayAuthenticate();
    if (filmCells == 0xffffffffu) { *diag = GLV_DIAG_FILM_INVALID; return vec3f(0.0); }
    if (filmCells > 0u) {
      let filmInside = ffRayInsideFilm(filmCells, ffRayPacketF32(11u), ffRayPacketF32(12u), ro0);
      if (filmInside == 2u) { *diag = GLV_DIAG_FILM_AMBIGUOUS; return vec3f(0.0); }
      if (filmInside == 1u) {
        if (initialMedium == GLV_MED_GLASS) { *diag = GLV_DIAG_FILM_AMBIGUOUS; return vec3f(0.0); }
        initialMedium = GLV_MED_WATER;
        initialWater = true;
      }
    }
  }
`:''}
  stack[0] = GlvPath(ro0, glvNormalizeSafe(rd0), vec3f(1.0), 0u, 0u, 0.0, ${floorFilmOptics?'initialWater':'false'}${analyticCaps?',vec3f(0.0),initialMedium':''});
  var radiance = vec3f(0.0);
  var events = 0u;

  for (var guard = 0u; guard < 64u; guard = guard + 1u) {
    if (sp == 0u) { break; }
    if (events >= GLV_MAX_EVENTS) {
      // Budget cutoff: preview environment, not converged transport.
      loop {
        if (sp == 0u) { break; }
        sp = sp - 1u;
        let leftover = stack[sp];
        radiance = radiance + leftover.weight * glvPreviewEnv(leftover.rd);
      }
      break;
    }

    sp = sp - 1u;
    var path = stack[sp];
    events = events + 1u;

    if (path.depth >= GLV_MAX_DEPTH) {
      radiance = radiance + path.weight * glvPreviewEnv(path.rd);
      continue;
    }
    if (!glvFinite3(path.ro) || !glvFinite3(path.rd) || !glvFinite3(path.weight)) {
      continue;
    }
    if (all(path.weight <= vec3f(1.0e-5))) {
      continue;
    }

    var localDiag = GLV_DIAG_NONE;
    let hit = glvNearestScene(path.ro, path.rd, pose, dims, path.originFeature, path.rayMin, path.originWater, ${analyticCaps?'path.originNormal, ':''}&localDiag);
    if (localDiag != GLV_DIAG_NONE) {
      *diag = localDiag;
      return vec3f(0.0);
    }

    if (hit.kind == GLV_SURF_NONE || !(hit.t < 1.0e29)) {
      radiance = radiance + path.weight * glvPreviewEnv(path.rd);
      continue;
    }

    let p = path.ro + path.rd * hit.t;
    let media = glvMediaForHit(path, hit, pose, dims);
    if (media.before > GLV_MED_GLASS || media.after > GLV_MED_GLASS) {
      *diag = ${analyticCaps?`10u;
      if(hit.kind==GLV_SURF_FLOOR){*diag=11u;}
      if(hit.kind==GLV_SURF_WALL){*diag=12u;}
      if(hit.kind==GLV_SURF_GLASS){*diag=13u;}`:'GLV_DIAG_LIQUID_INVALID;'}
      return vec3f(0.0);
    }
${analyticCaps?`    if(media.before!=path.medium){
      *diag=14u;
      if(hit.kind==GLV_SURF_GLASS){*diag=15u;}
      if(hit.kind==GLV_SURF_WATER){*diag=16u;}
      return vec3f(0.0);
    }`:''}
    let w = path.weight * media.attenuation;
    if (!glvFinite3(w)) {
      continue;
    }

    if (hit.kind == GLV_SURF_FLOOR || hit.kind == GLV_SURF_WALL) {
      radiance = radiance + w * glvShadeOpaque(hit.kind, p, hit.normal, path.rd);
      continue;
    }

    let dielectric = glvDielectricForHit(path.rd, hit.normal, media);
    let fresnel = dielectric.fresnel;
    let reflDir = dielectric.reflection;
    let tranDir = dielectric.transmission;
    let hasTransmit = dot(tranDir, tranDir) > 0.5 && fresnel < 1.0;
    let wr = fresnel;
    let wt = select(0.0, 1.0 - fresnel, hasTransmit);
    // Reflection and transmission branch weights sum to 1 (TIR => wt=0, wr=1).


    if (wr > 1.0e-5 && sp < GLV_MAX_RAYS) {
      stack[sp] = glvContinuePath(path, hit, reflDir, w * wr, pose, dims${analyticCaps?',path.medium':''});
      sp = sp + 1u;
    } else if (wr > 1.0e-5) {
      radiance = radiance + w * wr * glvPreviewEnv(reflDir);
    }

    if (hasTransmit && wt > 1.0e-5) {
      if (sp < GLV_MAX_RAYS) {
        stack[sp] = glvContinuePath(path, hit, tranDir, w * wt, pose, dims${analyticCaps?',media.after':''});
        sp = sp + 1u;
      } else {
        radiance = radiance + w * wt * glvPreviewEnv(tranDir);
      }
    }

  }

  if (!(all(radiance == radiance))) {
    return glvPreviewEnv(rd0);
  }
  return max(radiance, vec3f(0.0));
}

@vertex
fn vsMain(@builtin(vertex_index) vertexIndex: u32) -> VsOut {
  // Fullscreen triangle; UV origin at top-left for (1-2*uv.y) up mapping.
  let u = f32((vertexIndex << 1u) & 2u);
  let v = f32(vertexIndex & 2u);
  var out: VsOut;
  out.pos = vec4f(u * 2.0 - 1.0, 1.0 - v * 2.0, 0.0, 1.0);
  out.uv = vec2f(u, v);
  return out;
}

@fragment
fn fsMain(in: VsOut) -> @location(0) vec4f {
  let eye = glvU.eyeTanHalf.xyz;
  let tanHalf = glvU.eyeTanHalf.w;
  let right = glvU.rightAspect.xyz;
  let aspect = glvU.rightAspect.w;
  let up = glvU.upExposure.xyz;
  let exposure = glvU.upExposure.w;
  let forward = glvU.forwardOptions.xyz;
  let debugMode = glvU.forwardOptions.w;
  let dims = glvU.vesselDims;

  if (!glvFinite3(eye) || !glvFinite3(right) || !glvFinite3(up) || !glvFinite3(forward)
    || !glvFinite(tanHalf) || !glvFinite(aspect) || !glvFinite(exposure)
    || !(tanHalf > 0.0) || !(aspect > 0.0)) {
    return vec4f(glvLinearToSrgb(glvDiagColor(GLV_DIAG_CAM)), 1.0);
  }
  if (!glvDimsOk(dims)) {
    return vec4f(glvLinearToSrgb(glvDiagColor(GLV_DIAG_DIMS)), 1.0);
  }

  let hdr = ${hdrRead}();
  if (${analyticCaps?'!glvCapsAdmitted() || ':sparse ? '!sparsePublicationAdmitted() || ' : ''}hdr.ok == 0u || ${fieldDisabled}) {
    return vec4f(glvLinearToSrgb(glvDiagColor(GLV_DIAG_FIELD)), 1.0);
  }

  let pose = glvReadPose();
  if (pose.ok == 0u) {
    return vec4f(glvLinearToSrgb(glvDiagColor(GLV_DIAG_POSE)), 1.0);
  }

  let uv = in.uv;
  let rd = glvNormalizeSafe(
    forward
    + (2.0 * uv.x - 1.0) * right * tanHalf * aspect
    + (1.0 - 2.0 * uv.y) * up * tanHalf
  );

  // Optional debug: forwardOptions.w == 1 => normals, == 2 => medium class at first hit.
  if (debugMode > 0.5 && debugMode < 1.5) {
    var diag = GLV_DIAG_NONE;
    let hit = glvNearestScene(eye, rd, pose, dims, 0u, 0.0, false, ${analyticCaps?'vec3f(0.0), ':''}&diag);
    if (diag != GLV_DIAG_NONE) {
      return vec4f(glvLinearToSrgb(glvDiagColor(diag)), 1.0);
    }
    if (hit.kind == GLV_SURF_NONE) {
      return vec4f(glvLinearToSrgb(vec3f(0.05)), 1.0);
    }
    let nCol = hit.normal * 0.5 + vec3f(0.5);
    return vec4f(glvLinearToSrgb(max(nCol, vec3f(0.0))), 1.0);
  }
  if (debugMode > 1.5 && debugMode < 2.5) {
    var diag2 = GLV_DIAG_NONE;
    let hit2 = glvNearestScene(eye, rd, pose, dims, 0u, 0.0, false, ${analyticCaps?'vec3f(0.0), ':''}&diag2);
    if (diag2 != GLV_DIAG_NONE) {
      return vec4f(glvLinearToSrgb(glvDiagColor(diag2)), 1.0);
    }
    let p = eye + rd * select(0.05, hit2.t, hit2.kind != GLV_SURF_NONE);
    let medium = glvClassify(p, pose, dims);
    var mCol = vec3f(0.15, 0.15, 0.18);
    if (medium == GLV_MED_WATER) { mCol = vec3f(0.1, 0.35, 0.9); }
    if (medium == GLV_MED_GLASS) { mCol = vec3f(0.75, 0.9, 1.0); }
    return vec4f(glvLinearToSrgb(mCol), 1.0);
  }
${floorFilmPhysicalFirstHit?`
  // DIAGNOSTIC ONLY: physical first-hit including floor-film interfaces.
  // Not refractive proof / not a dielectric transport certificate.
  {
    var diagPhys = GLV_DIAG_NONE;
    let hitPhys = glvNearestScene(eye, rd, pose, dims, 0u, 0.0, false, vec3f(0.0), &diagPhys);
    if (diagPhys != GLV_DIAG_NONE) {
      return vec4f(glvLinearToSrgb(glvDiagColor(diagPhys)), 1.0);
    }
    if (hitPhys.kind == GLV_SURF_NONE || !(hitPhys.t < 1.0e29)) {
      return vec4f(glvLinearToSrgb(glvPreviewEnv(rd) * max(exposure, 0.0)), 1.0);
    }
    let pPhys = eye + rd * hitPhys.t;
    if (hitPhys.kind == GLV_SURF_FLOOR || hitPhys.kind == GLV_SURF_WALL) {
      let shaded = glvShadeOpaque(hitPhys.kind, pPhys, hitPhys.normal, rd) * max(exposure, 0.0);
      return vec4f(glvLinearToSrgb(max(shaded, vec3f(0.0))), 1.0);
    }
    var physCol = hitPhys.normal * 0.5 + vec3f(0.5);
    if (hitPhys.kind == GLV_SURF_WATER && hitPhys.feature == GLV_FILM_FEATURE) {
      physCol = mix(physCol, vec3f(0.15, 0.55, 0.95), 0.35);
    } else if (hitPhys.kind == GLV_SURF_WATER) {
      physCol = mix(physCol, vec3f(0.1, 0.35, 0.9), 0.35);
    } else if (hitPhys.kind == GLV_SURF_GLASS) {
      physCol = mix(physCol, vec3f(0.75, 0.9, 1.0), 0.35);
    }
    return vec4f(glvLinearToSrgb(max(physCol * max(exposure, 0.0), vec3f(0.0))), 1.0);
  }
`:''}
  var diagTrace = GLV_DIAG_NONE;
  let linear = glvTrace(eye, rd, pose, dims, &diagTrace);
  if (diagTrace != GLV_DIAG_NONE) {
    return vec4f(glvLinearToSrgb(glvDiagColor(diagTrace)), 1.0);
  }
  let exposed = max(linear * max(exposure, 0.0), vec3f(0.0));
  let mapped = select(exposed, vec3f(0.0), exposed != exposed);
  return vec4f(glvLinearToSrgb(mapped), 1.0);
}
`;

    return bindings + createLiquid()
      + (sparse ? createSparse({ publicationGuard: true, rangePruning: sparseRangePruning }) : '')
      + (analyticCaps ? capReaderSource : '')
      + (floorFilmReader ? `\n${floorFilmReader}\n` : '')
      + viewBody;
  }

  window.EngineShaderChunks = window.EngineShaderChunks || {};
  window.EngineShaderChunks.webgpuRay = Object.assign(
    window.EngineShaderChunks.webgpuRay || {},
    { createGlassLiquidViewWGSL }
  );
})();
