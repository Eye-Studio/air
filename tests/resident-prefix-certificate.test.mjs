import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readIndirectPrimaryEvidence } from '../tools/helpers/indirect-primary-evidence-reader.mjs';
import {
  createResidentPrefixCertificateWGSL,
  residentPrefixCertificate,
} from '../shaders/webgpu/resident-prefix-certificate.mjs';

const f = Math.fround;
const base = () => ({
  ro: [0, 4, 0], rd: [0, -1, 0], endT: 4,
  patchOrigin: [0, 0, 0], east: [1, 0, 0], up: [0, 1, 0], south: [0, 0, 1],
  lo: [-128, -128], hi: [128, 128], bodyCenter: [0, -6371000, 0],
});
const words = new Uint32Array(1);
const floats = new Float32Array(words.buffer);
function next(x, direction) {
  if (x === 0) return direction * 2 ** -149;
  floats[0] = x;
  words[0] += (x > 0 ? 1 : -1) * direction;
  return floats[0];
}

// Independent canonical oracle, NOT a translation of the certificate. Exercise
// both directed roundings, dot association, fusion/distribution and FTZ. This
// finite sample is deliberately not described as universal hardware coverage.
function canonicalMask(input, t, mode = 'exact') {
  if (t <= 0.01) return true;
  const { ro, rd, patchOrigin, east, up, south, lo, hi, bodyCenter } = input;
  const round = x => {
    if (mode === 'exact') return x;
    let y = f(x);
    if (mode === 'down' && y > x) y = next(y, -1);
    if (mode === 'up' && y < x) y = next(y, 1);
    return Math.abs(y) < 2 ** -126 ? 0 : y;
  };
  const add = (a, b) => round(a + b);
  const mul = (a, b) => round(a * b);
  const dot = (a, b) => {
    const terms = a.map((x, i) => mul(x, b[i]));
    return mode === 'up' ? add(terms[0], add(terms[1], terms[2]))
      : add(add(terms[2], terms[0]), terms[1]);
  };
  const pos = ro.map((x, i) => mode === 'fused' ? round(x + rd[i] * t)
    : add(x, mul(rd[i], t)));
  const local = axis => mode === 'distributed'
    ? add(add(dot(ro, axis), dot(rd.map(x => mul(x, t)), axis)), -dot(patchOrigin, axis))
    : dot(pos.map((x, i) => add(x, -patchOrigin[i])), axis);
  const x = local(east), z = local(south);
  const radial = pos.map((x, i) => add(x, -bodyCenter[i]));
  const squared = dot(radial, radial);
  // Include the inherited sqrt = 1/inverseSqrt path, not just Math.sqrt.
  let inverse = round(1 / Math.sqrt(squared));
  if (mode === 'up' || mode === 'down') {
    const sign = mode === 'up' ? 1 : -1;
    inverse = next(next(inverse, sign), sign);
  }
  const length = round(1 / inverse);
  const normalized = radial.map(x => round(x / length));
  return dot(normalized, up) > 0 && x >= lo[0] && x <= hi[0] && z >= lo[1] && z <= hi[1];
}

function assertImplication(input, samples = 33) {
  assert.equal(residentPrefixCertificate(input), true);
  for (let i = 0; i < samples; ++i) {
    const t = f(input.endT * i / (samples - 1));
    for (const mode of ['exact', 'nearest', 'up', 'down', 'fused', 'distributed']) {
      assert.equal(canonicalMask(input, t, mode), true, `${mode} t=${t} ${JSON.stringify(input)}`);
    }
  }
}

test('locked pure WGSL API, deterministic source, no resources or canonical body calls', () => {
  const source = createResidentPrefixCertificateWGSL();
  assert.equal(source, createResidentPrefixCertificateWGSL());
  assert.match(source, /fn residentPrefixCertificate\(ro: vec3f, rd: vec3f, endT: f32,\s*patchOrigin: vec3f, east: vec3f, up: vec3f, south: vec3f,\s*lo: vec2f, hi: vec2f, bodyCenter: vec3f\) -> bool/);
  assert.doesNotMatch(source, /@(group|binding|compute)|var<|override |uBodyCenter|terrainPatch|normalize\(/);
  assert.match(source, /bitcast<u32>\(x\)/);
  assert.match(source, /0x37800000u/); // 2^-16, not the subnormal cutoff alone.
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '63331e10b135b720f513a837ddbc1a28ff3ad132a58049b26f2b25acc2511e97');
});

test('actual canonical source still uses the qualified closed footprint and hemisphere', () => {
  const source = readFileSync(new URL('../shaders/webgpu/ray-intersections.js', import.meta.url), 'utf8');
  assert.match(source, /let d = pos - terrainPatchOriginAt\(base\);\s*return vec3f\(\s*dot\(d, terrainPatchEastAt\(base\)\),\s*dot\(d, terrainPatchUpAt\(base\)\),\s*dot\(d, terrainPatchSouthAt\(base\)\)/);
  assert.match(source, /local.x >= terrainReadAt\(base, TERRAIN_HDR_MIN_X\)[\s\S]*?local.z <= terrainReadAt\(base, TERRAIN_HDR_MAX_Z\)/);
  assert.match(source, /let radial = normalize\(ro \+ rd \* t - uBodyCenter\(\)\);\s*if \(dot\(radial, terrainPatchUpAt\(base\)\) > 0.0 && terrainInsideFootprintXZAt\(base, local\)\)/);
});

test('nonvacuous known floor prefix, endpoints, typed inputs and short normal prefixes', () => {
  assertImplication(base());
  const typed = base();
  for (const key of ['ro', 'rd', 'patchOrigin', 'east', 'up', 'south', 'lo', 'hi', 'bodyCenter']) {
    typed[key] = new Float32Array(typed[key]);
  }
  assert.equal(residentPrefixCertificate(typed), true);
  const short = base();
  short.endT = 2 ** -16;
  assertImplication(short);
});

test('whole prefix, not merely the known terrain endpoint, must be covered', () => {
  const crossing = base();
  crossing.ro = [200, 4, 0]; crossing.rd = [-1, f(-0.02), 0]; crossing.endT = 200;
  assert.equal(canonicalMask(crossing, 200), true);
  assert.equal(canonicalMask(crossing, 1), false);
  assert.equal(residentPrefixCertificate(crossing), false);
  const boundary = base();
  boundary.ro[0] = 128;
  assert.equal(canonicalMask(boundary, 1), true); // canonical edge is CLOSED.
  assert.equal(residentPrefixCertificate(boundary), false);
  for (const x of [next(128, -1), next(128, 1), 112, 113]) {
    boundary.ro[0] = x;
    assert.equal(residentPrefixCertificate(boundary), false);
  }
});

test('opposite, cancellation-prone and near-hemisphere cases explicitly fall back', () => {
  const opposite = base(); opposite.up = [0, -1, 0];
  assert.equal(residentPrefixCertificate(opposite), false);
  assert.equal(canonicalMask(opposite, 1), false);
  const mixed = base(); mixed.up = [f(0.6), f(0.8), 0]; mixed.bodyCenter[0] = 1000;
  assert.equal(canonicalMask(mixed, 1), true); // positive total is not sign coherence.
  assert.equal(residentPrefixCertificate(mixed), false);
  const near = base(); near.up = [1, 0, 0]; near.bodyCenter = [-128, -6371000, 0];
  assert.equal(canonicalMask(near, 1), true);
  assert.equal(residentPrefixCertificate(near), false);
  near.bodyCenter[0] = -1024;
  assertImplication(near);
});

test('malformed, overflow, subnormal, tiny axes and unsupported domains reject without throwing', () => {
  for (const input of [null, undefined, {}, { ro: [] }]) assert.equal(residentPrefixCertificate(input), false);
  for (const key of ['ro', 'rd', 'patchOrigin', 'east', 'up', 'south', 'lo', 'hi', 'bodyCenter']) {
    for (const bad of [NaN, Infinity, -Infinity, 2 ** -149, -(2 ** -149), 2 ** -17, 0.1, 2 ** 100]) {
      const input = base(); input[key][0] = bad;
      assert.equal(residentPrefixCertificate(input), false, `${key} ${bad}`);
    }
  }
  for (const endT of [0, -1, 1025, NaN, Infinity, 2 ** -149, 0.1]) {
    assert.equal(residentPrefixCertificate({ ...base(), endT }), false);
  }
  for (const change of [
    { lo: [128, -128] }, { up: [0, 0, 0] }, { ro: [65537, 0, 0] },
    { rd: [2, 0, 0] }, { bodyCenter: [0, -1000, 0] },
    { bodyCenter: [0, -33554432, 0] },
  ]) assert.equal(residentPrefixCertificate({ ...base(), ...change }), false);
});

let seed = 0x72b3a941;
function random() {
  seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
  return (seed >>> 0) / 4294967296;
}
const range = (a, b) => f(a + (b - a) * random());
const dot64 = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
function unit(v) {
  const length = Math.hypot(...v);
  return v.map(x => f(x / length));
}

test('seeded random F32 rotated floor prefixes: accepted witnesses are not vacuous', t => {
  let accepted = 0, rotated = 0, knownFloors = 0;
  for (let n = 0; n < 1000; ++n) {
    const up = unit([range(0.2, 1), range(0.2, 1), range(0.2, 1)]
      .map(x => random() < 0.5 ? -x : x));
    const east = unit([up[1], -up[0], 0]);
    const south = unit([
      east[1] * up[2] - east[2] * up[1],
      east[2] * up[0] - east[0] * up[2],
      east[0] * up[1] - east[1] * up[0],
    ]);
    const endT = range(1, 64);
    const patchOrigin = [range(-16000, 16000), range(-16000, 16000), range(-16000, 16000)];
    const rd = up.map(x => f(-x));
    const ro = patchOrigin.map((x, i) => f(x + up[i] * endT));
    const input = { ro, rd, endT, patchOrigin, east, up, south,
      lo: [-256, -256], hi: [256, 256], bodyCenter: up.map(x => f(-x * 6371000)) };
    // The F64 plane crossing is close to the supplied endT, so these are
    // meaningful floor-hit prefixes, not all-miss/zero-direction fixtures.
    const crossing = -dot64(ro.map((x, i) => x - patchOrigin[i]), up) / dot64(rd, up);
    assert.ok(Math.abs(crossing - endT) < 0.01);
    ++knownFloors;
    if (!residentPrefixCertificate(input)) continue;
    ++accepted;
    if (up.every(x => x !== 0)) ++rotated;
    assertImplication(input, 17);
  }
  assert.ok(accepted >= 900, `accepted=${accepted}`);
  assert.equal(rotated, accepted);
  t.diagnostic(`known floor prefixes=${knownFloors}; accepted=${accepted}; rotated=${rotated}; 6 oracle modes`);
});

test('F32 cancellation and lost-correlation envelopes, including cap-sized scene positions', () => {
  const input = base();
  input.ro = [65536, 4, 65536]; input.patchOrigin = [65536, 0, 65536];
  input.east = [f(Math.SQRT1_2), 0, f(-Math.SQRT1_2)];
  input.south = [f(Math.SQRT1_2), 0, f(Math.SQRT1_2)];
  assertImplication(input);
  input.lo = [-16, -16]; input.hi = [16, 16];
  assert.equal(residentPrefixCertificate(input), false);
  const long = base(); long.endT = 1024; long.ro[1] = 1024;
  long.rd = [f(1 / 3), -1, f(-1 / 3)];
  long.lo = [-2048, -2048]; long.hi = [2048, 2048];
  assertImplication(long, 257);
});

test('seeded F32 edge uncertainty and opposite hemispheres never guess a mask', () => {
  for (let n = 0; n < 1000; ++n) {
    const input = base();
    input.ro = [range(112, 144), range(1, 64), range(-64, 64)];
    input.endT = input.ro[1];
    assert.equal(residentPrefixCertificate(input), false);
    input.ro[0] = range(-64, 64);
    input.up = [0, -1, 0];
    assert.equal(residentPrefixCertificate(input), false);
    assert.equal(canonicalMask(input, f(input.endT / 2)), false);
  }
});

test('authenticated retained Earth terrain16 admits substantive actual floor prefixes', t => {
  const { read } = readIndirectPrimaryEvidence();
  const unpack = bytes => Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
  const packet = unpack(read('scene-16.bin')), frame = unpack(read('frame.bin'));
  const hit = read('target-0.bin'), material = read('target-2.bin');
  assert.equal(packet[0], 1); assert.equal(packet[1], 1);
  const cells = packet[2], spacing = packet[3];
  assert.equal(packet.length >= 32 + (cells + 1) ** 2, true);
  const patch = {
    patchOrigin: packet.slice(10, 13), east: packet.slice(13, 16),
    up: packet.slice(16, 19), south: packet.slice(19, 22),
    lo: [packet[4], packet[6]], hi: [packet[5], packet[7]], bodyCenter: frame.slice(56, 59),
  };
  assert.deepEqual(patch.east.map(x => x || 0), [1, 0, 0]);
  assert.deepEqual(patch.up, [0, f(0.3907311260700226), f(0.9205048680305481)]);
  assert.deepEqual(patch.lo, [-512, -512]); assert.deepEqual(patch.hi, [512, 512]);
  const ro = frame.slice(4, 7), width = frame[0], height = frame[1];
  const forward = frame.slice(72, 75), right = frame.slice(76, 79), cameraUp = frame.slice(80, 83);
  const bodyUp = unit(ro.map((x, i) => x - patch.bodyCenter[i]));
  const scale = Math.tan(frame[7] * Math.PI / 360);
  let floors = 0;
  const accepted = [];
  for (let pixel = 0; pixel < width * height; ++pixel) {
    // Actual retained material flag 1 and positive-hemisphere primary normal,
    // not metadata positions or invented rays. CPU reconstructs the unjittered
    // pixel-center ray from uploaded F32 projection (not a new GPU evaluation).
    if (material.readUInt16LE(pixel * 8 + 4) !== 0x3c00) continue;
    const normal = [0, 1, 2].map(i => hit.readFloatLE(pixel * 16 + i * 4));
    if (dot64(normal, bodyUp) <= 0.5) continue;
    const endT = hit.readFloatLE(pixel * 16 + 12);
    if (endT <= 0) continue;
    ++floors;
    const uvX = (pixel % width + 0.5 - width * 0.5) / height;
    const uvY = -(Math.floor(pixel / width) + 0.5 - height * 0.5) / height;
    const rd = unit(forward.map((x, i) => x + uvX * scale * right[i] + uvY * scale * cameraUp[i]));
    const input = { ...patch, ro, rd, endT };
    if (residentPrefixCertificate(input)) accepted.push(input);
  }
  assert.equal(floors, 53567);
  assert.ok(accepted.length > 50000, `accepted=${accepted.length}/${floors}`);
  let maxEndpointError = 0;
  for (let n = 0; n < 64; ++n) {
    const input = accepted[Math.floor(n * (accepted.length - 1) / 63)];
    assertImplication(input, 17);
    const delta = input.ro.map((x, i) => x + input.rd[i] * input.endT - patch.patchOrigin[i]);
    const [x, y, z] = [patch.east, patch.up, patch.south].map(axis => dot64(delta, axis));
    const i = Math.floor((x - patch.lo[0]) / spacing), j = Math.floor((z - patch.lo[1]) / spacing);
    assert.ok(i >= 0 && i < cells && j >= 0 && j < cells);
    const u = (x - patch.lo[0]) / spacing - i, v = (z - patch.lo[1]) / spacing - j;
    const h = (dx, dz) => packet[32 + (j + dz) * (cells + 1) + i + dx];
    // Independent barycentric height for actual [a,c,b]/[b,c,d] topology.
    const ground = u + v <= 1 ? h(0, 0) * (1 - u - v) + h(1, 0) * u + h(0, 1) * v
      : h(1, 0) * (1 - v) + h(0, 1) * (1 - u) + h(1, 1) * (u + v - 1);
    const error = Math.abs(y - ground);
    maxEndpointError = Math.max(maxEndpointError, error);
    assert.ok(error < 0.001, `retained resident endpoint error=${error}`);
  }
  t.diagnostic(`retained floor prefixes=${floors}; accepted=${accepted.length}; resident endpoint witnesses=64; max CPU mesh error=${maxEndpointError}m`);
});
