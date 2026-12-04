import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPointFineDomainFixture } from '../tools/point-fine-domain-fixture.mjs';
import { applyParentERPDirectionalSource, PARENT_ERP_CANDIDATE_REVISION } from '../tools/candidates/parent-erp-directional.mjs';
import {
  applyPointPairParentERPDirectionalSource,
  buildPairReliefWgsl,
  parseParentErpHelperFromModuleSource,
  summarizeHarnessAb,
  EXTERIOR_ANCHOR,
  EXTERIOR_REPLACEMENT,
  MOAT_SLICE_START,
  MOAT_SLICE_END,
  MARKER,
  PAIR_MARKER,
  HARNESS_REVISION,
  DEFAULT_DATA_HOST,
  EXPECTED_PAIR_SCHEMA,
  ROCKET_PAD_PAIR,
  schema4ExteriorSample,
  exteriorPairDistance,
  parentERPDirectionalTraceOracle,
  rocketPadRayBank,
  rocketPadGrazingRayBank,
  rocketPadHarnessRayBank,
  buildConstructedDiscriminatorRayBank,
  readPairDescriptor,
  globalReliefPointTraceDistanceJs,
  CONSTRUCTED_DISCRIMINATOR_COUNT,
  instrumentErpParentAdmission,
  resolvePointDataHost,
  wrapParentErpHarnessWgsl,
  stripParentErpMarkers,
} from './point-pair-parent-erp-source.mjs';

const parentErpModule = readFileSync(new URL('../tools/candidates/parent-erp-directional.mjs', import.meta.url), 'utf8');
const parentErpHelper = parseParentErpHelperFromModuleSource(parentErpModule);
const hashReliefSourceWasm = source => createHash('sha256').update(stripParentErpMarkers(source)).digest('hex');

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const pairBase = () => buildPairReliefWgsl(ray.createGlobalReliefWGSL(), range, 'baseline');
const stripMarkers = stripParentErpMarkers;
const fn = (s, n) => range(stripMarkers(s), n).text;

test('shared source pins: baseline and candidate relief hashes differ only by ERP exterior graft', () => {
  const base = ray.createGlobalReliefWGSL();
  const baseline = buildPairReliefWgsl(base, range, 'baseline');
  const candidate = buildPairReliefWgsl(base, range, 'candidate', parentErpHelper);
  assert.notEqual(hashReliefSourceWasm(baseline), hashReliefSourceWasm(candidate));
  assert.match(candidate, /parentERPDirectionalTrace/);
  assert.doesNotMatch(baseline, /parentERPDirectionalTrace/);
});

test('test-only transform: schema4 exterior ERP only; overlap/moat and unrelated functions untouched', () => {
  const specialized = pairBase();
  const changed = buildPairReliefWgsl(ray.createGlobalReliefWGSL(), range, 'candidate', parentErpHelper);
  assert.match(changed, /pointPairParentERPDirectional:schema4-exterior-v1/);
  const trace = fn(changed, 'globalReliefTraceSample');
  const canonical = fn(specialized, 'globalReliefTraceSample');
  assert.equal(trace.split(EXTERIOR_REPLACEMENT).length, 2);
  assert.match(trace, /if \(globalRelief\[0\] == 4\.0\) \{[\s\S]*parentERPDirectionalTrace/);
  assert.equal(trace.slice(trace.indexOf(MOAT_SLICE_START),
    trace.indexOf(MOAT_SLICE_END) + MOAT_SLICE_END.length),
  canonical.slice(canonical.indexOf(MOAT_SLICE_START),
    canonical.indexOf(MOAT_SLICE_END) + MOAT_SLICE_END.length));
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'globalReliefPointActorMask',
    'intersectGlobalReliefDistance', 'globalReliefHeaderOk']) {
    assert.equal(fn(changed, name), fn(specialized, name), name);
  }
  assert.throws(() => applyParentERPDirectionalSource(stripMarkers(specialized), range),
    /globalReliefSampleHeight|policy drift/);
});

test('transform fails closed on exterior anchor drift', () => {
  const specialized = pairBase();
  const drift = specialized.replace(EXTERIOR_ANCHOR, EXTERIOR_ANCHOR.replace('distance, 0.0', 'distance, 0.1'));
  assert.throws(() => applyPointPairParentERPDirectionalSource(drift, range, { helper: parentErpHelper }),
    /exterior anchor drift/);
  assert.throws(() => applyPointPairParentERPDirectionalSource(
    buildPairReliefWgsl(ray.createGlobalReliefWGSL(), range, 'candidate', parentErpHelper), range,
    { helper: parentErpHelper }), /Unmodified point-pair parent ERP/);
});

test('deterministic cap: min(actor,camera) exterior distance picks nearest window', () => {
  const cases = [
    { actor: 820, camera: 210, cap: 210, nearest: 'camera' },
    { actor: 180, camera: 940, cap: 180, nearest: 'actor' },
    { actor: 450, camera: 450, cap: 450, nearest: 'tie' },
  ];
  for (const c of cases) {
    const { distance } = exteriorPairDistance(c.actor, c.camera);
    assert.equal(distance, c.cap, JSON.stringify(c));
    const sample = schema4ExteriorSample(4, c.actor, c.camera, () => [-1, 0]);
    assert.equal(sample.mode, 'fallback');
    assert.equal(sample.reach, c.cap);
    assert.equal(sample.w, 0);
  }
});

test('ERP oracle: grazing exterior admits; pole ray and v3 path stay fallback-only', () => {
  const packet = new Float32Array(16 + 602 * 602 + 200);
  packet.set([4, 1, 4, 2, -10, 100, 2, 0, 0, 16, 602, 35, 12, 0.5, 10800, 16 + 602 * 602]);
  packet[16 + 602 * 602] = 1;
  packet[16 + 602 * 602 + 37] = 16 + 602 * 602 + 80;
  const hooks = {
    parentVersion: () => 1,
    direction: () => [0, 0.999, 0.04],
    fineCoordinate: () => [6.1, 9.2],
    pointVector: () => [0, 0, 0, 0],
    east: dir => normalize3(cross3([0, 1, 0], dir)),
    north: (dir, east) => normalize3(cross3(dir, east)),
    intervalProduct: (a, b) => {
      const p = [a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]];
      return [Math.min(...p), Math.max(...p)];
    },
  };
  const R_BODY = 6371000;
  const pos = [0, R_BODY + 50, 0];
  const rd = [1, 0.02, 0];
  const ll = [1, 2];
  const field = 120;
  const parentBound = 80;
  const tangent = 0.5;
  const erpReachCap = 5000;
  const active = parentERPDirectionalTraceOracle(packet, hooks, pos, rd, ll, field, parentBound, tangent, erpReachCap);
  assert.ok(active[0] > 0 && active[0] < parentBound, 'ERP tightens bound');
  const erpSample = schema4ExteriorSample(4, 6000, 9000, () => active);
  assert.equal(erpSample.mode, 'erp');
  assert.equal(erpSample.w, 1);
  assert.equal(erpSample.reach, Math.min(erpReachCap, active[1]));

  const poleHooks = { ...hooks, direction: () => [0.04, 0.999, 0] };
  const pole = parentERPDirectionalTraceOracle(packet, poleHooks, pos, rd, ll, field, parentBound, tangent, erpReachCap);
  assert.equal(pole[0], -1);
  const v3Sample = schema4ExteriorSample(3, 6000, 9000, () => active);
  assert.equal(v3Sample.mode, 'fallback');
});

test('candidate coverage gate: at least one ERP-active and one fallback-only discriminator', t => {
  const summary = [];
  const erpActive = schema4ExteriorSample(4, 8000, 12000, () => [2.5, 4000]);
  summary.push(erpActive);
  const fallbackOnly = schema4ExteriorSample(4, 8000, 12000, () => [-1, 0]);
  summary.push(fallbackOnly);
  assert.equal(erpActive.mode, 'erp');
  assert.equal(fallbackOnly.mode, 'fallback');
  const erpCases = summary.filter(s => s.mode === 'erp');
  assert.ok(erpCases.length >= 1, 'insufficient ERP exercise');
  t.diagnostic(`modes=${summary.map(s => s.mode).join(',')}; erpReach=${erpActive.reach}; fallbackReach=${fallbackOnly.reach}`);
});

test('ERP admission instrumentation patches exterior branch only, not march trace.w', () => {
  const candidate = buildPairReliefWgsl(ray.createGlobalReliefWGSL(), range, 'candidate', parentErpHelper);
  const instrumented = instrumentErpParentAdmission(stripMarkers(candidate));
  assert.match(instrumented, /harnessParentErpAdmission = harnessParentErpAdmission \+ 1\.0/);
  assert.doesNotMatch(instrumented, /harnessMaxErpTraceW/);
  const wrapped = wrapParentErpHarnessWgsl(stripMarkers(candidate), { trackParentErpAdmission: true });
  assert.match(wrapped, /harnessIntersectPass = 1u/);
  assert.match(wrapped, /harnessParentErpAdmission = 0\.0/);
});

test('harness ab summary: rejects false pass, flat solar, missing discriminator ERP, and baseline miss', () => {
  const radial = rocketPadRayBank(6371000);
  const grazing = [{ id: 'g', probe: 'grazing', origin: [0, 0, 0], direction: [1, 0, 0] },
    { id: 'a', probe: 'support-boundary', origin: [0, 0, 0], direction: [1, 0, 0] },
    { id: 'c', probe: 'support-boundary', origin: [0, 0, 0], direction: [1, 0, 0] }];
  const rays = [...radial, ...grazing];
  const n = rays.length;
  const base = new Float32Array(n * 4);
  const cand = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    base[i * 4] = 100 + i;
    base[i * 4 + 1] = 1;
    cand[i * 4] = base[i * 4];
    cand[i * 4 + 1] = 1;
  }
  assert.equal(summarizeHarnessAb(base, cand, { rays }).status, 'INCONCLUSIVE', 'no parent ERP admissions');
  cand[2] = 2;
  assert.equal(summarizeHarnessAb(base, cand, { rays }).status, 'INCONCLUSIVE', 'radial-only ERP is insufficient');
  for (let i = radial.length; i < n; i++) {
    base[i * 4] = -1;
    cand[i * 4 + 2] = 1;
  }
  assert.equal(summarizeHarnessAb(base, cand, { rays }).status, 'FAIL', 'discriminator baseline miss vs hit');
  for (let i = radial.length; i < n; i++) {
    base[i * 4] = 50 + i;
    cand[i * 4] = base[i * 4];
  }
  for (let i = 0; i < n; i++) {
    const solar = i % 3 === 0 ? 1 : 0;
    base[i * 4 + 1] = solar;
    cand[i * 4 + 1] = solar;
  }
  const flat = new Float32Array(cand);
  assert.equal(summarizeHarnessAb(base, flat, { rays }).status, 'PASS');
  flat[4] = 1;
  assert.equal(summarizeHarnessAb(base, flat, { rays }).status, 'FAIL');
  const uniformSolar = new Float32Array(cand);
  for (let i = 0; i < n; i++) {
    uniformSolar[i * 4 + 1] = 1;
    base[i * 4 + 1] = 1;
  }
  assert.equal(summarizeHarnessAb(base, uniformSolar, { rays }).status, 'INCONCLUSIVE', 'all-same solar control');
});

test('constructed discriminator bank uses packet supports, exterior trace, and fine core', () => {
  const fixture = buildPointFineDomainFixture();
  const composed = fixture.cases.find(c => c.id === 'v4-camera-fallback');
  const packet = composed.packet;
  const R = fixture.radius;
  const centerRay = composed.rays[2];
  const built = buildConstructedDiscriminatorRayBank(R, {
    packet,
    sampleParentHeight: (lat, lon) => {
      const radius = R + packet[5];
      const u = [Math.cos(lat * Math.PI / 180) * Math.sin(lon * Math.PI / 180),
        Math.sin(lat * Math.PI / 180), Math.cos(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180)];
      const p = u.map(v => v * radius);
      const latR = Math.asin(p[1] / Math.hypot(...p));
      const lonR = Math.atan2(p[0], p[2]);
      return Math.hypot(...p) - R - (latR * 180 / Math.PI); // placeholder won't be used if noGo
    },
    pair: { padLat: 7, padLon: 0, overlapCols: 288, colOffset: 225 },
    rebasePacket: () => packet,
  });
  assert.ok(built.noGo || built.rays.length <= CONSTRUCTED_DISCRIMINATOR_COUNT);
  const actor = readPairDescriptor(packet, 'actor');
  assert.ok(actor.supportRadius > 1000 && actor.center.every(Number.isFinite));
  const dist = globalReliefPointTraceDistanceJs(packet, actor.offset, centerRay.origin, R);
  assert.ok(Number.isFinite(dist));
  assert.equal(rocketPadHarnessRayBank(6371000).length, rocketPadRayBank(6371000).length);
  assert.equal(rocketPadGrazingRayBank(6371000).length, 0);
});

test('synthetic schema4 exterior trace matches globalReliefPointTraceDistance broad phase', () => {
  const packet = new Float32Array(16 + 602 * 602 + 200);
  packet.set([4, 1, 4, 2, -10, 100, 2, 0, 0, 16, 602, 35, 12, 0.5, 10800, 16 + 602 * 602]);
  packet[16 + 602 * 602] = 1;
  const d = 16 + 602 * 602;
  packet[d + 36] = 25900;
  packet.set([0, 6371000 + 800, 0], d + 4);
  const pos = [50000, 6371000 + 1200, 0];
  const broad = Math.hypot(...pos.map((v, i) => v - packet[d + 4 + i])) - packet[d + 36];
  assert.ok(broad > 1);
  assert.equal(globalReliefPointTraceDistanceJs(packet, d, pos, 6371000), Math.fround(broad));
});

test('browser harness fixture declares rocket pad bank and revision', () => {
  const html = readFileSync(new URL('./point-pair-parent-erp-gpu.html', import.meta.url), 'utf8');
  assert.match(html, /id="run"/);
  assert.match(html, /resolvePointDataHost/);
  assert.match(html, /buildConstructedDiscriminatorRayBank/);
  assert.match(html, /CONSTRUCTED_DISCRIMINATOR_COUNT/);
  assert.match(html, /Run GPU A\/B/);
  assert.match(html, /buildPairReliefWgsl/);
  assert.match(html, /summarizeHarnessAb/);
  assert.equal(ROCKET_PAD_PAIR.eastX, 2880);
  assert.equal(EXPECTED_PAIR_SCHEMA, 4);
  assert.equal(DEFAULT_DATA_HOST, '');
  assert.equal(resolvePointDataHost(new URLSearchParams(), 'https://engine.test'), 'https://engine.test');
  assert.equal(rocketPadRayBank(6371000).length, 8);
  assert.match(HARNESS_REVISION, /erp-disc-v3/);
});

const fallbackValidator = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallbackValidator) ? fallbackValidator : null);
test('optional Naga: point-pair specialized expand with schema4 exterior parent ERP', { skip: !validator }, () => {
  const graph = manifest.buildSpecularTransportWGSL(ray, {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false,
  });
  const specialized = buildPairReliefWgsl(graph.files['specular-expand.wgsl'], range, 'baseline');
  const source = buildPairReliefWgsl(graph.files['specular-expand.wgsl'], range, 'candidate', parentErpHelper);
  assert.match(specialized, new RegExp(PAIR_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(source, new RegExp(MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const result = spawnSync(validator, [], { input: stripMarkers(source), encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

function normalize3(v) {
  const l = Math.hypot(...v) || 1;
  return v.map(x => x / l);
}
function cross3(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}