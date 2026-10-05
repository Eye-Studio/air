import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assembleImplicitFloorSource,
  IMPLICIT_FLOOR_BOUNDARY_FNS,
  IMPLICIT_FLOOR_FLOOR_FNS,
  IMPLICIT_FLOOR_PLACEHOLDERS,
  IMPLICIT_FLOOR_QUERY_SLOTS,
  IMPLICIT_FLOOR_MAX_FLUID,
  IMPLICIT_FLOOR_MAX_CAPACITY,
  IMPLICIT_FLOOR_METRICS_ADAPTER,
} from '../engine/water/implicit-floor-source.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const boundary = read('../shaders/compute/liquid-surface-energy-boundary.wgsl');
const floor = read('../shaders/compute/liquid-floor-boundary.wgsl');
const template = read('../shaders/compute/liquid-implicit-floor.wgsl');

test('fluid witness admission preserves closed-ball and exhaustive fallback under clear-pass validation',()=>{
  const body=extract(template,'floorAdmittedKnown');
  assert.match(body,/witness < params\.control\.x.*witness < params\.control\.z.*witness < arrayLength\(&positions\)/);
  assert.match(body,/validParticle\(pj\).*precisionOk\(pj\.xyz\)/);
  assert.match(body,/closedBall\(center, pj\.xyz, radius\)/);
  assert.match(body,/return floorAdmitted\(center, radius\)/);
  assert.match(extract(template,'clearImplicitFloor'),/for \(var j = 0u; j < n; j\+\+\)/);
  assert.equal((template.match(/let (?:hit|selfHit) = floorAdmittedKnown\(/g)||[]).length,4);
});

function extract(source, name) {
  const needle = `fn ${name}(`;
  const start = source.indexOf(needle);
  const brace = source.indexOf('{', start);
  let depth = 0;
  let end = brace;
  for (; end < source.length; end++) {
    if (source[end] === '{') depth += 1;
    else if (source[end] === '}') {
      depth -= 1;
      if (depth === 0) { end += 1; break; }
    }
  }
  return source.slice(start, end);
}

test('canonical sources and template expose unique numerical functions and 729 placeholders', () => {
  assert.equal(IMPLICIT_FLOOR_QUERY_SLOTS, 729);
  assert.equal(IMPLICIT_FLOOR_MAX_FLUID, 512);
  assert.equal(IMPLICIT_FLOOR_MAX_CAPACITY, 2048);
  assert.equal(IMPLICIT_FLOOR_PLACEHOLDERS.length, 10);
  assert.ok(Object.isFrozen(IMPLICIT_FLOOR_PLACEHOLDERS));
  for (const name of IMPLICIT_FLOOR_BOUNDARY_FNS) {
    assert.equal(boundary.split(`fn ${name}(`).length - 1, 1);
  }
  assert.equal(floor.split('fn closedBall(').length - 1, 1);
  assert.equal(extract(floor, 'closedBall').split('fp.metrics').length - 1, 3);
  for (const token of IMPLICIT_FLOOR_PLACEHOLDERS) {
    assert.equal(template.split(token).length - 1, 1);
  }
  assert.match(template, /ABI 96B:/);
  assert.match(template, /const QUERY_SLOTS: u32 = 729u;/);
  assert.doesNotMatch(template, /fn finite\(|fn closedBall\(/);
  assert.equal(template.split('@group(0) @binding(').length - 1, 9);
  assert.equal(template.split('@compute @workgroup_size(64)').length - 1, 5);
});

test('assembly transplants unique kernels, entries, bindings and fail-closed publication', () => {
  const wgsl = assembleImplicitFloorSource(boundary, floor, template);
  for (const name of IMPLICIT_FLOOR_BOUNDARY_FNS) {
    assert.equal(wgsl.split(`fn ${name}(`).length, 2);
    assert.equal(extract(wgsl, name), extract(boundary, name));
  }
  assert.equal(wgsl.split('fn closedBall(').length, 2);
  assert.equal(extract(wgsl, 'closedBall').split('fp.metrics').length - 1, 0);
  assert.equal(extract(wgsl, 'closedBall').split(IMPLICIT_FLOOR_METRICS_ADAPTER).length - 1, 3);
  assert.doesNotMatch(wgsl, /fp\.metrics|\bfp\./);
  for (const name of [
    'clearImplicitFloor', 'densityImplicitReal', 'densityImplicitFloor',
    'forceImplicitFloor', 'publishImplicitFloor',
  ]) {
    assert.equal(wgsl.split(`fn ${name}(`).length, 2);
  }
  assert.match(wgsl, /@group\(0\) @binding\(1\) var<storage, read> positions: array<vec4f>;/);
  assert.match(wgsl, /@group\(0\) @binding\(2\) var<storage, read> volumes: array<f32>;/);
  assert.match(wgsl, /@group\(0\) @binding\(4\) var<storage, read_write> virtualDensities: array<vec4f>;/);
  assert.match(wgsl, /@group\(0\) @binding\(8\) var<storage, read> frozen: array<vec4f>;/);
  assert.doesNotMatch(wgsl, /@group\(0\) @binding\(9\)/);
  assert.match(wgsl, /return 8\.0 \/ \(27\.0 \* PI\);/);
  assert.equal(wgsl.split('let forcePrefactor = 2.0 * params.physical.x / 81.0;').length - 1, 2);
  assert.match(wgsl, /atomicLoad\(&status\[2\]\) == count \* QUERY_SLOTS/);
  assert.match(wgsl, /Success writes only the active prefix/);
  assert.match(wgsl, /published\[i\] = candidate\[i\];/);
  assert.match(wgsl, /published\[i\] = frozen\[i\];/);
  const publish = extract(wgsl, 'publishImplicitFloor');
  assert.doesNotMatch(publish, /atomicStore|atomicOr|atomicAdd/);
  assert.doesNotMatch(wgsl, /__IMPLICIT_FLOOR_FN_/);
  assert.equal(wgsl.split(template).length - 1, 0);
});

test('missing duplicate truncated functions and placeholders fail closed', () => {
  for (const value of [undefined, '', 42, {}, null]) {
    assert.throws(() => assembleImplicitFloorSource(value, floor, template), /missing boundary source/);
    assert.throws(() => assembleImplicitFloorSource(boundary, value, template), /missing floor source/);
    assert.throws(() => assembleImplicitFloorSource(boundary, floor, value), /missing template source/);
  }
  assert.throws(() => assembleImplicitFloorSource(boundary, floor, assembleImplicitFloorSource(boundary, floor, template)),
    /already assembled/);
  for (const name of [...IMPLICIT_FLOOR_BOUNDARY_FNS, ...IMPLICIT_FLOOR_FLOOR_FNS]) {
    const src = name === 'closedBall' ? floor : boundary;
    const otherB = name === 'closedBall' ? boundary : src.replace(`fn ${name}(`, `fn missing${name}(`);
    const otherF = name === 'closedBall' ? src.replace('fn closedBall(', 'fn missingClosedBall(') : floor;
    assert.throws(() => assembleImplicitFloorSource(otherB, otherF, template), /missing function/);
  }
  assert.throws(() => assembleImplicitFloorSource(boundary + '\nfn finite(x: f32) -> bool { return true; }\n', floor, template),
    /duplicate function finite/);
  const truncated = boundary.replace(extract(boundary, 'shape'), 'fn shape(q: f32) -> f32 {');
  assert.throws(() => assembleImplicitFloorSource(truncated, floor, template), /truncated braces shape/);
  for (const token of IMPLICIT_FLOOR_PLACEHOLDERS) {
    assert.throws(() => assembleImplicitFloorSource(boundary, floor, template.replace(token, `changed-${token.slice(2, -2)}`)),
      /changed source anchor count 1/);
    assert.throws(() => assembleImplicitFloorSource(boundary, floor, template.replace(token, token + token)),
      /changed source anchor count 1/);
    assert.throws(() => assembleImplicitFloorSource(boundary, floor, template.replace(token, '')),
      /changed source anchor count 1/);
  }
  assert.throws(() => assembleImplicitFloorSource(boundary, floor.replaceAll('fp.metrics', 'fp.other'), template),
    /closedBall metrics anchor/);
});
