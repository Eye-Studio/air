/** Opt-in counted CSR prefix: host bind/dispatch stay upper bounds; active n may be shorter. */
function fail(reason) {
  throw new Error(`dynamic boundary count ${reason}`);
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

function assertEnergyGuards(source) {
  if (countNeedle(source, 'arrayLength(&offsets) != n + 1u') !== 0
    || countNeedle(source, 'arrayLength(&offsets) == count + 1u') !== 0)
    fail('stale exact CSR length');
  if (countNeedle(source, 'arrayLength(&offsets) < n + 1u') !== 1
    || countNeedle(source, 'arrayLength(&offsets) > 65537u') !== 1
    || countNeedle(source, 'arrayLength(&offsets) >= count + 1u') !== 1
    || countNeedle(source, 'arrayLength(&offsets) <= 65537u') !== 1) fail('prefix length anchors');
  if (countNeedle(source, 'n >= arrayLength(&offsets) || i + 1u >= arrayLength(&offsets)') !== 2
    || countNeedle(source, 'if (!sawSelf) { fail(); return; }') !== 1
    || countNeedle(source, 'offsets[0] != 0u') !== 1
    || countNeedle(source, 'offsets[n] > arrayLength(&neighbors)') !== 1
    || countNeedle(source, 'offsets[0] == 0u') !== 1
    || countNeedle(source, 'offsets[count] <= arrayLength(&neighbors)') !== 1
    || countNeedle(source, 'atomicAdd(&status[2], end - start);') !== 1
    || countNeedle(source, 'atomicLoad(&status[2]) == offsets[count]') !== 1
    || countNeedle(source, 'if (j >= n || (previous != 0xffffffffu && j <= previous)) { fail(); return; }') !== 2
    || countNeedle(source, 'if (edge >= arrayLength(&neighbors)) { fail(); return; }') !== 2
    || countNeedle(source, 'c.z > 16000000u') !== 1) fail('CSR self/edges/counters');
  if (countNeedle(source, 'fn shape(') !== 1 || countNeedle(source, 'fn shapeDerivative(') !== 1
    || countNeedle(source, 'fn pairWeight(') !== 1
    || countNeedle(source, 'let forcePrefactor = 2.0 * params.physical.x / 81.0;') !== 1) fail('numerical body');
}

function assertKickGuards(source) {
  if (countNeedle(source, 'arrayLength(&offsets) != n + 1u') !== 0) fail('stale exact CSR length');
  if (countNeedle(source, 'arrayLength(&offsets) < n + 1u') !== 1
    || countNeedle(source, 'arrayLength(&offsets) > 65537u') !== 1) fail('prefix length anchors');
  if (countNeedle(source, 'if (offsets[0] != 0u) { rejectKick(id.x); return; }') !== 1
    || countNeedle(source, 'if (offsets[n] > params.control.w || offsets[n] < n) { rejectKick(id.x); return; }') !== 1
    || countNeedle(source, 'if (energyStatus[1] != n) { rejectKick(id.x); return; }') !== 1
    || countNeedle(source, 'if (energyStatus[2] != offsets[n]) { rejectKick(id.x); return; }') !== 1
    || countNeedle(source, 'if (energyStatus[3] != n) { rejectKick(id.x); return; }') !== 1)
    fail('CSR self/edges/counters');
  if (countNeedle(source, 'var delta = force.xyz / mass;') !== 1
    || countNeedle(source, 'let mass = params.time.y;') !== 1) fail('numerical body');
}

/** Indexed energy: exact offsets length becomes a bounded active prefix. Ordinary source unchanged. */
export function specializeDynamicBoundaryEnergy(source) {
  let next = normalizeSource(source);
  if (countNeedle(next, '65537u') !== 0) fail('already specialized');
  next = replaceCounted(next, 'arrayLength(&offsets) != n + 1u',
    'arrayLength(&offsets) < n + 1u || arrayLength(&offsets) > 65537u', 1);
  next = replaceCounted(next, 'arrayLength(&offsets) == count + 1u',
    'arrayLength(&offsets) >= count + 1u && arrayLength(&offsets) <= 65537u', 1);
  assertEnergyGuards(next);
  return next;
}

/** Kick: exact offsets length becomes a bounded active prefix. Ordinary source unchanged. */
export function specializeDynamicBoundaryKick(source) {
  let next = normalizeSource(source);
  if (countNeedle(next, '65537u') !== 0) fail('already specialized');
  next = replaceCounted(next,
    'if (arrayLength(&offsets) != n + 1u) { rejectKick(id.x); return; }',
    'if (arrayLength(&offsets) < n + 1u || arrayLength(&offsets) > 65537u) { rejectKick(id.x); return; }',
    1);
  assertKickGuards(next);
  return next;
}
