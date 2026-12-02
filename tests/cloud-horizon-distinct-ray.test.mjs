import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SURFACE_RAY_BIAS = 2.0;

function loadCloudApi() {
  const ctx = { window: { EngineShaderChunks: {} } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(root, 'shaders/webgpu/ray-footprint.js'), 'utf8'), ctx, {
    filename: 'shaders/webgpu/ray-footprint.js',
  });
  vm.runInContext(readFileSync(join(root, 'shaders/webgpu/ray-clouds.js'), 'utf8'), ctx, {
    filename: 'shaders/webgpu/ray-clouds.js',
  });
  return ctx.window.EngineRayClouds;
}

const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]);
    return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  },
  cross: (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
};

/** Mirrors `intersectGravityBodyShellRange` from shaders/webgpu/ray-intersections.js */
function intersectGravityBodyShellRangeSource(ro, rd, radius, cam, bodyCenter, camHeight, bodyRadius) {
  const up = v3.norm(v3.sub(cam, bodyCenter));
  const rel = v3.sub(ro, cam);
  const radialOffset = v3.dot(rel, up);
  const tangent = v3.sub(rel, v3.scale(up, radialOffset));
  const h = camHeight + radialOffset + (bodyRadius - radius);
  const c = h * (2 * radius + h) + v3.dot(tangent, tangent);
  const b = (radius + h) * v3.dot(up, rd) + v3.dot(tangent, rd);
  const a = v3.dot(rd, rd);
  const disc = b * b - a * c;
  if (disc < 0) return { x: -1, y: -1 };
  const sq = Math.sqrt(disc);
  const q = -b - (b >= 0 ? sq : -sq);
  if (Math.abs(q) < 1e-12) return { x: -b / a, y: -b / a };
  const t0 = q / a;
  const t1 = c / q;
  return { x: Math.min(t0, t1), y: Math.max(t0, t1) };
}

/** Independent unit-sphere quadratic at origin; radius is absolute distance from body center. */
function intersectRaySphereAnalytic(ro, rd, radius) {
  const b = 2 * v3.dot(ro, rd);
  const c = v3.dot(ro, ro) - radius * radius;
  const disc = b * b - 4 * c;
  if (disc < 0) return [];
  const sq = Math.sqrt(disc);
  const inv = 0.5;
  const t0 = (-b - sq) * inv;
  const t1 = (-b + sq) * inv;
  return [t0, t1].filter((t) => t > 1e-9).sort((x, y) => x - y);
}

function intersectGravityBodyProxy(ro, rd, bodyRadius, localUp) {
  const bias = v3.add(ro, v3.scale(localUp, SURFACE_RAY_BIAS));
  const b = 2 * v3.dot(bias, rd);
  const c = v3.dot(bias, bias) - bodyRadius * bodyRadius;
  const disc = b * b - 4 * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) * 0.5;
  return t > 0 ? t : -1;
}

/** Mirrors WGSL `cloudPrimaryShellPath` in shaders/webgpu/ray-clouds.js */
function cloudPrimaryShellPathSource(rd, maxDist, scene) {
  const { cam, bodyCenter, bodyRadius, cloudBottom, cloudTop, camHeight } = scene;
  const outerRadius = bodyRadius + Math.max(cloudTop, cloudBottom + 250);
  const range = intersectGravityBodyShellRangeSource(cam, rd, outerRadius, cam, bodyCenter, camHeight, bodyRadius);
  if (range.y <= 0) return [0, 0, 0];
  const localUp = v3.norm(v3.sub(cam, bodyCenter));
  let pathStart = Math.max(range.x, 0);
  let pathEnd = range.y;
  if (maxDist > 0) pathEnd = Math.min(pathEnd, maxDist);
  const bodyHit = intersectGravityBodyProxy(cam, rd, bodyRadius, localUp);
  if (bodyHit > 0) pathEnd = Math.min(pathEnd, bodyHit);
  const path = Math.max(pathEnd - pathStart, 0);
  return [pathStart, path, pathStart + 0.5 * path];
}

/** Mirrors WGSL `cloudPrimaryRepresentativeDirection` */
function cloudPrimaryRepresentativeDirectionSource(rd, stratifyUv, spread, camRight, camUp) {
  const delta = v3.add(
    v3.scale(camRight, stratifyUv[0]),
    v3.scale(camUp, stratifyUv[1]),
  );
  return v3.norm(v3.add(rd, v3.scale(delta, spread * 0.5)));
}

function cloudPrimaryPixelFilterActiveFromShellSource(rd, shell, scene, api) {
  const path = shell[1];
  if (path <= 0.0001) return false;
  const gate = api.cloudPrimaryPixelFilterGate({
    camHeightM: scene.camHeight,
    cloudBottomM: scene.cloudBottom,
    cloudTopM: scene.cloudTop,
    fovDeg: scene.fovDeg,
    resY: scene.resY,
    rayMuUp: v3.dot(rd, v3.norm(v3.sub(scene.cam, scene.bodyCenter))),
    cloudPathM: path,
    cloudMidDistM: shell[2],
  });
  return gate.filterActive;
}

function primarySkyBranchDecision(rd, shell, scene, api) {
  const filterActive = cloudPrimaryPixelFilterActiveFromShellSource(rd, shell, scene, api);
  if (!filterActive) {
    return {
      filterActive: false,
      marchRd: rd,
      marchShell: shell,
      reusesCenterShellForMarch: true,
    };
  }
  const spread = api.rayPrimaryAngularSpread((scene.fovDeg * Math.PI) / 180, scene.resY);
  const marchRd = cloudPrimaryRepresentativeDirectionSource(rd, scene.stratifyUv, spread, scene.camRight, scene.camUp);
  const marchShell = cloudPrimaryShellPathSource(marchRd, scene.maxDist, scene);
  return {
    filterActive: true,
    marchRd,
    marchShell,
    reusesCenterShellForMarch: false,
  };
}

test('source contract exposes representative direction and shell path without duplicating full shaders', () => {
  const api = loadCloudApi();
  const wgsl = api.createRayCloudsWGSL(true);
  assert.match(wgsl, /fn cloudPrimaryRepresentativeDirection\(/);
  assert.match(wgsl, /fn cloudPrimaryShellPath\(/);
  assert.match(wgsl, /let marchRd = cloudPrimaryRepresentativeDirection\(rd, stratifyUv, maxDist\)/);
  assert.match(wgsl, /let marchShell = cloudPrimaryShellPath\(marchRd, maxDist\)/);
  assert.doesNotMatch(wgsl, /let marchShell = shell;/);
});

test('orbital horizon: camera ray misses the body but the cloud filter ray hits', () => {
  const api = loadCloudApi();
  const bodyRadius = 6_371_000;
  const bodyCenter = [0, 0, 0];
  const camHeight = 400_000;
  const cam = [0, bodyRadius + camHeight, 0];
  const localUp = v3.norm(v3.sub(cam, bodyCenter));
  const angle = Math.asin(bodyRadius / (cam[1] + SURFACE_RAY_BIAS)) + 0.0004;
  const forwardAngle = angle - Math.PI / 6;
  const camForward = [Math.sin(forwardAngle), -Math.cos(forwardAngle), 0];
  const camRight = v3.norm(v3.cross(camForward, localUp));
  const camUp = v3.norm(v3.cross(camRight, camForward));
  const rd = [Math.sin(angle), -Math.cos(angle), 0];
  const fovScale = Math.tan(Math.PI / 3);
  const stratifyUv = [
    v3.dot(v3.sub(rd, camForward), camRight) / fovScale,
    -v3.dot(v3.sub(rd, camForward), camUp) / fovScale,
  ];

  const scene = {
    cam,
    bodyCenter,
    bodyRadius,
    camHeight,
    cloudBottom: 2000,
    cloudTop: 12_000,
    fovDeg: 120,
    resY: 540,
    maxDist: -1,
    camRight,
    camUp,
    stratifyUv,
  };

  const centerShell = cloudPrimaryShellPathSource(rd, scene.maxDist, scene);
  const branch = primarySkyBranchDecision(rd, centerShell, scene, api);
  assert.ok(branch.filterActive);
  assert.ok(centerShell[1] > 0.0001, 'source outer-sphere path remains positive for filter');

  const biased = v3.add(cam, v3.scale(localUp, SURFACE_RAY_BIAS));
  assert.equal(intersectRaySphereAnalytic(biased, rd, bodyRadius).length, 0);
  assert.ok(intersectRaySphereAnalytic(biased, branch.marchRd, bodyRadius)[0] > 0);

  assert.ok(branch.marchShell[1] > 0.0001);
  assert.ok(
    Math.abs(branch.marchShell[0] - centerShell[0]) > 1
      || Math.abs(branch.marchShell[1] - centerShell[1]) > 1,
    'march shell must not reuse center shell geometry',
  );

  const wrongReusePath = Math.max(branch.marchShell[1] > 0 ? centerShell[1] : 0, 0);
  assert.ok(
    Math.abs(wrongReusePath - branch.marchShell[1]) > 1,
    'reusing center shell path for representative march misstates segment length',
  );
});

test('same-ray reuse when compact filter is off matches integratePrimarySkyClouds branch', () => {
  const api = loadCloudApi();
  const bodyRadius = 6_371_000;
  const bodyCenter = [0, 0, 0];
  const camHeight = 5000;
  const cam = [0, bodyRadius + camHeight, 0];
  const localUp = v3.norm(v3.sub(cam, bodyCenter));
  const camForward = v3.norm(v3.sub(localUp, [0.08, 0, 0]));
  const camRight = v3.norm(v3.cross(camForward, localUp));
  const camUp = v3.norm(v3.cross(camRight, camForward));
  const rd = localUp;

  const scene = {
    cam,
    bodyCenter,
    bodyRadius,
    camHeight,
    cloudBottom: 2000,
    cloudTop: 12_000,
    fovDeg: 75,
    resY: 1080,
    maxDist: -1,
    camRight,
    camUp,
    stratifyUv: [0.75, 0.75],
  };

  const centerShell = cloudPrimaryShellPathSource(rd, scene.maxDist, scene);
  const branch = primarySkyBranchDecision(rd, centerShell, scene, api);
  assert.equal(branch.filterActive, false);
  assert.deepEqual(branch.marchRd, rd);
  assert.deepEqual(branch.marchShell, centerShell);
  assert.equal(branch.reusesCenterShellForMarch, true);
});

test('independent analytic sphere matches source shell range when camera-origin ray hits', () => {
  const bodyRadius = 6_371_000;
  const cloudTop = 12_000;
  const camHeight = 800_000;
  const cam = [0, bodyRadius + camHeight, 0];
  const rd = v3.norm([1, -0.515, 0]);
  const outer = bodyRadius + cloudTop;
  const src = intersectGravityBodyShellRangeSource(cam, rd, outer, cam, [0, 0, 0], camHeight, bodyRadius);
  const ana = intersectRaySphereAnalytic(cam, rd, outer);
  assert.ok(src.y > 0 && ana.length === 2);
  assert.ok(Math.abs(src.x - ana[0]) < 2e-3);
  assert.ok(Math.abs(src.y - ana[1]) < 2e-3);
});
