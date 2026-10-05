/** Fail-closed force-proof kick specialization for implicit-floor status. Not a new kernel. */
import {
  IMPLICIT_FLOOR_MAX_FLUID,
  IMPLICIT_FLOOR_MAX_REAL,
  IMPLICIT_FLOOR_SLOTS,
} from './implicit-floor-parameters.mjs';

function fail(reason) {
  throw new Error(`implicit floor kick ${reason}`);
}

function countNeedle(source, needle) {
  if (typeof needle !== 'string' || !needle) fail('empty source anchor');
  let count = 0, from = 0;
  while (true) {
    const at = source.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

function replaceCounted(source, needle, next, expected) {
  if (countNeedle(source, needle) !== expected) fail(`changed source anchor count ${expected}`);
  return source.split(needle).join(next);
}

function normalizeSource(source) {
  if (typeof source !== 'string' || !source.trim()) fail('missing source');
  return source.replaceAll('\r\n', '\n');
}

const OFFSETS_BINDING = '@group(0) @binding(5) var<storage, read> offsets: array<u32>;\n';
const OFFSETS_LENGTH = '  if (arrayLength(&offsets) != n + 1u) { rejectKick(id.x); return; }\n';
const OFFSETS_ZERO = '  if (offsets[0] != 0u) { rejectKick(id.x); return; }\n';
const OFFSETS_BOUND =
  '  if (offsets[n] > params.control.w || offsets[n] < n) { rejectKick(id.x); return; }\n';
const STATUS2_CSR = 'if (energyStatus[2] != offsets[n]) { rejectKick(id.x); return; }';
const STATUS0 = 'if (energyStatus[0] != 0u) { rejectKick(id.x); return; }';

function assertImplicitKick(source) {
  if (countNeedle(source, OFFSETS_BINDING) !== 0) fail('stale offsets binding');
  if (countNeedle(source, 'arrayLength(&offsets)') !== 0) fail('stale offsets length');
  if (countNeedle(source, 'if (offsets[0] != 0u)') !== 0) fail('stale offsets[0]');
  if (countNeedle(source, 'offsets[n] > params.control.w') !== 0) fail('stale offsets bound');
  if (countNeedle(source, STATUS2_CSR) !== 0) fail('stale CSR status2');
  if (countNeedle(source, `if (countF > ${IMPLICIT_FLOOR_MAX_FLUID}u) { rejectKick(id.x); return; }`) !== 1
    || countNeedle(source, `if (n > ${IMPLICIT_FLOOR_MAX_REAL}u) { rejectKick(id.x); return; }`) !== 1
    || countNeedle(source,
      `if (n * ${IMPLICIT_FLOOR_SLOTS}u > params.control.w) { rejectKick(id.x); return; }`) !== 1)
    fail('proof work budget anchors');
  if (countNeedle(source,
    `if (energyStatus[2] != n * ${IMPLICIT_FLOOR_SLOTS}u) { rejectKick(id.x); return; }`) !== 1
    || countNeedle(source, 'if (energyStatus[1] != n) { rejectKick(id.x); return; }') !== 1
    || countNeedle(source, 'if (energyStatus[3] != n) { rejectKick(id.x); return; }') !== 1
    || countNeedle(source, STATUS0) !== 1)
    fail('implicit status anchors');
  if (countNeedle(source, 'var delta = force.xyz / mass;') !== 1
    || countNeedle(source, 'let mass = params.time.y;') !== 1
    || countNeedle(source, 'force[axis] * (params.time.x / mass)') !== 1
    || countNeedle(source, 'fn publishBoundaryKick') !== 1
    || countNeedle(source, 'atomicOr(&frameStatus[0], 1u)') !== 1)
    fail('numerical body');
  if (countNeedle(source, '@group(0) @binding(6) var<storage, read_write> kicked:') !== 1
    || countNeedle(source, '@group(0) @binding(7) var<storage, read_write> frameStatus:') !== 1
    || countNeedle(source, '@group(0) @binding(8) var<storage, read_write> candidate:') !== 1)
    fail('storage binding layout');
}

/** CSR offset proof -> implicit floor status[2]==n*729; numerical kick body unchanged. */
export function specializeImplicitFloorKick(source) {
  let next = normalizeSource(source);
  if (countNeedle(next, `n * ${IMPLICIT_FLOOR_SLOTS}u`) !== 0) fail('already specialized');
  next = replaceCounted(next, OFFSETS_BINDING, '', 1);
  next = replaceCounted(next, OFFSETS_LENGTH, '', 1);
  next = replaceCounted(next, OFFSETS_ZERO, '', 1);
  next = replaceCounted(next, OFFSETS_BOUND, '', 1);
  next = replaceCounted(next, STATUS2_CSR,
    `if (energyStatus[2] != n * ${IMPLICIT_FLOOR_SLOTS}u) { rejectKick(id.x); return; }`, 1);
  next = replaceCounted(next, STATUS0,
    `if (countF > ${IMPLICIT_FLOOR_MAX_FLUID}u) { rejectKick(id.x); return; }\n`
    + `  if (n > ${IMPLICIT_FLOOR_MAX_REAL}u) { rejectKick(id.x); return; }\n`
    + `  if (n * ${IMPLICIT_FLOOR_SLOTS}u > params.control.w) { rejectKick(id.x); return; }\n`
    + `  ${STATUS0}`, 1);
  assertImplicitKick(next);
  return next;
}
