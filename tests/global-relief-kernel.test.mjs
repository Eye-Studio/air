import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadWGSL() {
  const context = { window: { EngineShaderChunks: {} } };
  vm.runInNewContext(readFileSync(join(root, 'shaders/webgpu/global-relief.js'), 'utf8'), context);
  return context.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
}

function packHeader({ width, height, minHeight, maxHeight, lipschitz, northPoleMean, southPoleMean, elevations, enabled = 1, version = 1 }) {
  const buf = new Float32Array(16 + elevations.length);
  buf[0] = version; buf[1] = enabled; buf[2] = width; buf[3] = height;
  buf[4] = minHeight; buf[5] = maxHeight; buf[6] = lipschitz;
  buf[7] = northPoleMean; buf[8] = southPoleMean;
  buf.set(elevations, 16);
  return buf;
}

function constantGrid(width, height, value) {
  return Float32Array.from({ length: width * height }, () => value);
}

/** Mirrors engine/terrain/global-relief.mjs sampleHeight (pixel-area EPSG:4326). */
function sampleHeight(buf, lat, lon) {
  const width = buf[2], height = buf[3];
  const northPole = buf[7], southPole = buf[8];
  const elevations = buf.subarray(16);
  const normalized = ((lon + 180) % 360 + 360) % 360;
  const x = normalized / 360 * width - 0.5;
  const rawY = (90 - lat) / 180 * height - 0.5;
  const y = Math.max(0, Math.min(height - 1, rawY));
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const read = (cx, cy) => elevations[cy * width + ((cx % width + width) % width)];
  const row = cy => read(ix, cy) * (1 - fx) + read(ix + 1, cy) * fx;
  if (rawY < 0) return northPole + (row(0) - northPole) * (rawY + 0.5) * 2;
  if (rawY > height - 1) return southPole + (row(height - 1) - southPole) * (height - 0.5 - rawY) * 2;
  return row(iy) * (1 - fy) + row(Math.min(height - 1, iy + 1)) * fy;
}

function radialAltitude(pos, camPos, bodyCenter, cameraHeight, R) {
  const up = sub(camPos, bodyCenter);
  const upN = scale(up, 1 / Math.hypot(...up));
  const d = sub(pos, camPos);
  const vertical = dot(d, upN);
  const tangent = sub(d, scale(upN, vertical));
  const h = cameraHeight + vertical;
  const tt = dot(tangent, tangent);
  return (h * (2 * R + h) + tt) / (Math.sqrt((R + h) ** 2 + tt) + R);
}

function direction(pos, camPos, bodyCenter, cameraHeight, R) {
  const up = sub(camPos, bodyCenter);
  const upN = scale(up, 1 / Math.hypot(...up));
  const d = sub(pos, camPos);
  const v = add(scale(upN, R + cameraHeight), d);
  return scale(v, 1 / Math.hypot(...v));
}

function latLon(dir) {
  return {
    lat: Math.asin(Math.max(-1, Math.min(1, dir[1]))) * 180 / Math.PI,
    lon: Math.atan2(dir[0], dir[2]) * 180 / Math.PI,
  };
}

function shellRange(ro, rd, camPos, bodyCenter, cameraHeight, R, radius) {
  const up = sub(camPos, bodyCenter);
  const upN = scale(up, 1 / Math.hypot(...up));
  const rel = sub(ro, camPos);
  const radialOffset = dot(rel, upN);
  const tangent = sub(rel, scale(upN, radialOffset));
  const h = (cameraHeight + radialOffset) + (R - radius);
  const c = h * (2 * radius + h) + dot(tangent, tangent);
  const b = (radius + h) * dot(upN, rd) + dot(tangent, rd);
  const a = dot(rd, rd);
  const disc = b * b - a * c;
  if (disc < 0) return [-1, -1];
  const s = Math.sqrt(disc);
  const q = -b - (b >= 0 ? s : -s);
  if (Math.abs(q) < 1e-12) {
    const t = -b / a;
    return [t, t];
  }
  const t0 = q / a, t1 = c / q;
  return [Math.min(t0, t1), Math.max(t0, t1)];
}

/** CPU oracle for conservative Lipschitz sphere tracing. Does not execute GPU. */
function intersectGlobalReliefCPU(buf, ro, rd, minT, maxT, frame) {
  const { camPos, bodyCenter, cameraHeight, R } = frame;
  if (buf[1] <= 0.5 || Math.abs(buf[0] - 1) >= 0.5 || !(buf[6] >= 1) || buf.length < 16 + buf[2] * buf[3]) {
    return { t: -1 };
  }
  const maxH = buf[5], L = buf[6];
  const shell = shellRange(ro, rd, camPos, bodyCenter, cameraHeight, R, R + maxH);
  let tEnter = Math.max(minT, shell[0]);
  const tExit = Math.min(maxT, shell[1]);
  if (tEnter < 0) tEnter = 0;
  if (!(tEnter <= tExit)) return { t: -1 };
  const rdLen = Math.max(Math.hypot(...rd), 1e-12);
  const field = (t) => {
    const pos = [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
    const dir = direction(pos, camPos, bodyCenter, cameraHeight, R);
    const ll = latLon(dir);
    return radialAltitude(pos, camPos, bodyCenter, cameraHeight, R) - sampleHeight(buf, ll.lat, ll.lon);
  };
  let t = tEnter;
  let f = field(t);
  if (Math.abs(f) <= Math.max(0.05, Math.abs(t) * 1e-6)) return { t, f };
  for (let i = 0; i < 96; i++) {
    const stepT = Math.abs(f) / (L * rdLen);
    let tNext = Math.min(t + stepT, tExit);
    const fNext = field(tNext);
    const tol = Math.max(0.05, Math.abs(tNext) * 1e-6);
    if (Math.abs(fNext) <= tol) return { t: tNext, f: fNext };
    if (f * fNext <= 0) {
      const denom = fNext - f;
      let tHit = Math.abs(denom) > 1e-30 ? t - f * (tNext - t) / denom : tNext;
      tHit = Math.min(tExit, Math.max(tEnter, tHit));
      return { t: tHit, f: field(tHit) };
    }
    if (tNext >= tExit - 1e-12) return { t: -1 };
    t = tNext;
    f = fNext;
  }
  return { t: -1 };
}

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function surfaceFrame(R, height, camHeight = height + 2) {
  const bodyCenter = [0, 0, 0];
  const camPos = [0, 0, R + camHeight];
  return { camPos, bodyCenter, cameraHeight: camHeight, R };
}

test('IIFE exports createGlobalReliefWGSL with required ABI symbols', () => {
  const wgsl = loadWGSL();
  assert.match(wgsl, /fn globalReliefEnabled\(\) -> bool/);
  assert.match(wgsl, /fn intersectGlobalRelief\(ro: vec3f, rd: vec3f, minT: f32, maxT: f32\) -> vec4f/);
  assert.match(wgsl, /@group\(0\) @binding\(18\) var<storage, read> globalRelief: array<f32>/);
  assert.match(wgsl, /intersectGravityBodyShellRange/);
  assert.match(wgsl, /GLOBAL_RELIEF_MAX_STEPS: i32 = 192/);
  assert.doesNotMatch(wgsl, /fixed.?step|sphere fallback|inflate/i);
  assert.equal(loadWGSL(), wgsl);
});

test('polar and date-line sampling match global-relief.mjs collapse/wrap', () => {
  const width = 4, height = 2;
  const elevations = Float32Array.from([10, 20, 30, 40, 50, 60, 70, 80]);
  const north = (10 + 20 + 30 + 40) / 4;
  const south = (50 + 60 + 70 + 80) / 4;
  const buf = packHeader({
    width, height, minHeight: 10, maxHeight: 80, lipschitz: 1,
    northPoleMean: north, southPoleMean: south, elevations,
  });
  assert.ok(Math.abs(sampleHeight(buf, 90, 0) - north) < 1e-9);
  assert.ok(Math.abs(sampleHeight(buf, 90, 179) - north) < 1e-9);
  assert.ok(Math.abs(sampleHeight(buf, -90, -180) - south) < 1e-9);
  // Date line: lon +/-180 share the same wrapped seam sample.
  assert.equal(sampleHeight(buf, 0, 180), sampleHeight(buf, 0, -180));
  const mid = sampleHeight(buf, 0, 0);
  assert.ok(Number.isFinite(mid));
});

test('translated-frame radial altitude stays precise near a large radius surface', () => {
  const R = 6_371_000;
  const H = 400;
  const frame = surfaceFrame(R, H, H + 1.5);
  const pos = [0, 0, R + H];
  const alt = radialAltitude(pos, frame.camPos, frame.bodyCenter, frame.cameraHeight, R);
  assert.ok(Math.abs(alt - H) < 1e-3, `alt=${alt}`);
  // Naive |pos-center|-R loses digits; oracle must not use it.
  const naive = Math.hypot(...pos) - R;
  assert.ok(Math.abs(naive - H) > Math.abs(alt - H) || Math.abs(naive - H) < 1e-2);
});

test('constant elevated sphere: outside entry hit', () => {
  const R = 1000, H = 25, width = 8, height = 4;
  const buf = packHeader({
    width, height, minHeight: H, maxHeight: H, lipschitz: 1,
    northPoleMean: H, southPoleMean: H, elevations: constantGrid(width, height, H),
  });
  const frame = surfaceFrame(R, H, H + 80);
  const ro = frame.camPos;
  const rd = [0, 0, -1];
  const hit = intersectGlobalReliefCPU(buf, ro, rd, 0, 1e9, frame);
  assert.ok(hit.t > 0);
  assert.ok(Math.abs(hit.t - (frame.cameraHeight - H)) < 0.2, `t=${hit.t}`);
  assert.ok(Math.abs(hit.f) <= Math.max(0.05, hit.t * 1e-6) + 1e-3);
});

test('constant depressed sphere: from-inside exit', () => {
  const R = 1000, H = -40, width = 8, height = 4;
  const buf = packHeader({
    width, height, minHeight: H, maxHeight: H, lipschitz: 1,
    northPoleMean: H, southPoleMean: H, elevations: constantGrid(width, height, H),
  });
  // Camera below the constant surface (inside), looking outward.
  const frame = surfaceFrame(R, H, H - 20);
  const ro = frame.camPos;
  const rd = [0, 0, 1];
  const hit = intersectGlobalReliefCPU(buf, ro, rd, 0, 1e9, frame);
  assert.ok(hit.t > 0, 'expected exit hit');
  assert.ok(Math.abs(hit.f) <= 0.2, `f=${hit.f}`);
});

test('positive elevated sphere miss and near-tangency classification', () => {
  const R = 500, H = 10, width = 8, height = 4;
  const buf = packHeader({
    width, height, minHeight: H, maxHeight: H, lipschitz: 1,
    northPoleMean: H, southPoleMean: H, elevations: constantGrid(width, height, H),
  });
  const frame = surfaceFrame(R, H, H + 100);
  const miss = intersectGlobalReliefCPU(buf, [R + H + 200, 0, 0], [0, 1, 0], 0, 1e9, frame);
  assert.equal(miss.t, -1);
  // Grazing: impact parameter just outside outer radius => miss; just inside => hit or tight miss.
  const outer = R + H;
  const grazeMiss = intersectGlobalReliefCPU(buf, [outer + 5, 0, 0], [0, 0, -1], 0, 1e9, frame);
  assert.equal(grazeMiss.t, -1);
  const grazeIn = intersectGlobalReliefCPU(buf, [outer - 2, 0, -outer], [0, 0, 1], 0, 1e9, frame);
  assert.ok(grazeIn.t > 0, 'constant-height sphere has an exact outer-shell grazing root');
});

test('disabled or truncated header is a miss without indexing payload', () => {
  const R = 1000, H = 0, width = 4, height = 2;
  const good = packHeader({
    width, height, minHeight: 0, maxHeight: 0, lipschitz: 1,
    northPoleMean: 0, southPoleMean: 0, elevations: constantGrid(width, height, 0),
  });
  const frame = surfaceFrame(R, 0, 50);
  const disabled = good.slice();
  disabled[1] = 0;
  assert.equal(intersectGlobalReliefCPU(disabled, frame.camPos, [0, 0, -1], 0, 1e9, frame).t, -1);
  const truncated = good.subarray(0, 20);
  assert.equal(intersectGlobalReliefCPU(truncated, frame.camPos, [0, 0, -1], 0, 1e9, frame).t, -1);
  const badL = good.slice();
  badL[6] = 0.5;
  assert.equal(intersectGlobalReliefCPU(badL, frame.camPos, [0, 0, -1], 0, 1e9, frame).t, -1);
});
