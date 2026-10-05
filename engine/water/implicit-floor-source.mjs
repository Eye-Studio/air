/** Assemble implicit-floor WGSL from canonical numerical functions. Not a second kernel. */
import { IMPLICIT_FLOOR_SLOTS, IMPLICIT_FLOOR_MAX_REAL, IMPLICIT_FLOOR_MAX_FLUID as MAX_FLUID,
  IMPLICIT_FLOOR_ENTRIES } from './implicit-floor-parameters.mjs';

export const IMPLICIT_FLOOR_QUERY_SLOTS = IMPLICIT_FLOOR_SLOTS;
export const IMPLICIT_FLOOR_MAX_FLUID = MAX_FLUID;
export const IMPLICIT_FLOOR_MAX_CAPACITY = IMPLICIT_FLOOR_MAX_REAL;

export const IMPLICIT_FLOOR_BOUNDARY_FNS = Object.freeze([
  'finite', 'finite3', 'finite4', 'validParticle', 'support',
  'shape', 'shapeDerivative', 'softWeight', 'pairWeight',
]);

export const IMPLICIT_FLOOR_FLOOR_FNS = Object.freeze(['closedBall']);

export const IMPLICIT_FLOOR_METRICS_ADAPTER =
  'vec4f(params.physical.x, params.floor.x, params.floor.y, params.floor.z)';

export const IMPLICIT_FLOOR_PLACEHOLDERS = Object.freeze(
  [...IMPLICIT_FLOOR_BOUNDARY_FNS, ...IMPLICIT_FLOOR_FLOOR_FNS]
    .map((name) => `__IMPLICIT_FLOOR_FN_${name}__`),
);

const ENTRIES = IMPLICIT_FLOOR_ENTRIES;

function fail(reason) {
  throw new Error(`implicit floor source ${reason}`);
}

function countNeedle(source, needle) {
  if (typeof needle !== 'string' || !needle) fail('empty source anchor');
  let count = 0;
  let from = 0;
  while (true) {
    const at = source.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

function functionStarts(source, name) {
  const needle = `fn ${name}(`;
  const starts = [];
  let from = 0;
  while (true) {
    const at = source.indexOf(needle, from);
    if (at < 0) return starts;
    const before = at === 0 ? '\n' : source[at - 1];
    if (before === '\n' || before === ' ' || at === 0) starts.push(at);
    from = at + needle.length;
  }
}

function extractNamedFunction(source, name) {
  const starts = functionStarts(source, name);
  if (starts.length === 0) fail(`missing function ${name}`);
  if (starts.length !== 1) fail(`duplicate function ${name}`);
  const start = starts[0];
  const brace = source.indexOf('{', start);
  if (brace < 0) fail(`truncated braces ${name}`);
  let depth = 0;
  let end = brace;
  for (; end < source.length; end++) {
    const ch = source[end];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        end += 1;
        break;
      }
    }
  }
  if (depth !== 0) fail(`truncated braces ${name}`);
  const text = source.slice(start, end);
  if (!text.endsWith('}') || countNeedle(text, `fn ${name}(`) !== 1) fail(`truncated braces ${name}`);
  return text;
}

function adaptClosedBall(text) {
  if (countNeedle(text, 'fp.metrics') !== 3) fail('closedBall metrics anchor');
  const next = text.split('fp.metrics').join(IMPLICIT_FLOOR_METRICS_ADAPTER);
  if (next.includes('fp.') || countNeedle(next, IMPLICIT_FLOOR_METRICS_ADAPTER) !== 3) {
    fail('closedBall metrics adapter');
  }
  return next;
}

function substitutePlaceholder(template, name, body) {
  const token = `__IMPLICIT_FLOOR_FN_${name}__`;
  if (countNeedle(template, token) !== 1) fail(`changed source anchor count 1`);
  return template.split(token).join(body);
}

function assertAssembled(source, extracted) {
  if ((source.match(/@compute @workgroup_size\(64\)/g) || []).length !== 5) fail('entry count');
  for (const name of ENTRIES) {
    if (countNeedle(source, `fn ${name}(`) !== 1) fail(`entry names ${name}`);
  }
  for (const token of IMPLICIT_FLOOR_PLACEHOLDERS) {
    if (source.includes(token)) fail('unsubstituted placeholder');
  }
  for (const [name, body] of extracted) {
    if (countNeedle(source, `fn ${name}(`) !== 1) fail(`numerical function ${name}`);
    if (!source.includes(body)) fail(`transplant ${name}`);
  }
  if (source.includes('fp.metrics') || source.includes('fp.')) fail('floor params residue');
  if (countNeedle(source, IMPLICIT_FLOOR_METRICS_ADAPTER) !== 3) fail('metrics adapter');
  if (countNeedle(source, '@group(0) @binding(0)') !== 1
    || countNeedle(source, '@group(0) @binding(8)') !== 1
    || source.includes('@group(0) @binding(9)')) fail('binding contract');
  if (countNeedle(source, 'var<storage, read> positions: array<vec4f>;') !== 1
    || countNeedle(source, 'var<storage, read> volumes: array<f32>;') !== 1
    || countNeedle(source, 'var<storage, read_write> densities: array<vec4f>;') !== 1
    || countNeedle(source, 'var<storage, read_write> virtualDensities: array<vec4f>;') !== 1
    || countNeedle(source, 'var<storage, read_write> candidate: array<vec4f>;') !== 1
    || countNeedle(source, 'var<storage, read_write> status: array<atomic<u32>, 4>;') !== 1
    || countNeedle(source, 'var<storage, read_write> published: array<vec4f>;') !== 1
    || countNeedle(source, 'var<storage, read> frozen: array<vec4f>;') !== 1) fail('storage ABI');
  if (countNeedle(source, 'const QUERY_SLOTS: u32 = 729u;') !== 1
    || countNeedle(source, 'slot >= QUERY_SLOTS') !== 1
    || countNeedle(source, 'count * QUERY_SLOTS') !== 1) fail('query 729');
  if (countNeedle(source, 'return 8.0 / (27.0 * PI);') !== 1
    || countNeedle(source, 'let forcePrefactor = 2.0 * params.physical.x / 81.0;') !== 2
    || countNeedle(source, 'let pairRatio = ratioI.x * ratioJ.x;') !== 1
    || countNeedle(source, 'let pairRatio = ratioI.x * 1.0;') !== 1) fail('weighted core');
  if (countNeedle(source, 'atomicLoad(&status[2]) == count * QUERY_SLOTS') !== 1
    || countNeedle(source, 'published[i] = candidate[i];') !== 1
    || countNeedle(source, 'published[i] = frozen[i];') !== 1) {
    fail('publication contract');
  }
  const publish = extractNamedFunction(source, 'publishImplicitFloor');
  if (publish.includes('atomicStore') || publish.includes('atomicOr') || publish.includes('atomicAdd')) {
    fail('publish status writes');
  }
  if (countNeedle(source, 'ABI 96B:') !== 1) fail('uniform 96');
}

/** Canonical numerical core + implicit-floor template. Host still owns RHI/dispatch. */
export function assembleImplicitFloorSource(boundarySource, floorSource, templateSource) {
  if (typeof boundarySource !== 'string' || !boundarySource.trim()) fail('missing boundary source');
  if (typeof floorSource !== 'string' || !floorSource.trim()) fail('missing floor source');
  if (typeof templateSource !== 'string' || !templateSource.trim()) fail('missing template source');
  const boundary = boundarySource.replaceAll('\r\n', '\n');
  const floor = floorSource.replaceAll('\r\n', '\n');
  let next = templateSource.replaceAll('\r\n', '\n');
  if (next.includes('fn finite(') || next.includes('fn closedBall(')) fail('already assembled');
  for (const token of IMPLICIT_FLOOR_PLACEHOLDERS) {
    if (countNeedle(next, token) !== 1) fail('changed source anchor count 1');
  }
  const extracted = [];
  for (const name of IMPLICIT_FLOOR_BOUNDARY_FNS) {
    const body = extractNamedFunction(boundary, name);
    extracted.push([name, body]);
    next = substitutePlaceholder(next, name, body);
  }
  const closedBall = adaptClosedBall(extractNamedFunction(floor, 'closedBall'));
  extracted.push(['closedBall', closedBall]);
  next = substitutePlaceholder(next, 'closedBall', closedBall);
  assertAssembled(next, extracted);
  return next;
}
