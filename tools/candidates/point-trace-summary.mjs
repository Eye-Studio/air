import { buildPointTraceSummary } from '../../engine/terrain/point-trace-summary.mjs';

const REDUCTION = `  let data = u32(globalRelief[d + 2u]);
  var dx = vec2f(1e30, -1e30); var dy = vec2f(1e30, -1e30); var previous = vec4f(0.0);
  var heights = vec2f(1e30, -1e30);
  for (var y = 0u; y < 4u; y++) {
    let row = globalReliefPointVector(data + (first.y + y) * size.x + first.x);
    heights = vec2f(min(heights.x, min(min(row.x, row.y), min(row.z, row.w))), max(heights.y, max(max(row.x, row.y), max(row.z, row.w))));
    let deltaX = row.yzw - row.xyz;
    dx = vec2f(min(dx.x, min(min(deltaX.x, deltaX.y), deltaX.z)), max(dx.y, max(max(deltaX.x, deltaX.y), deltaX.z)));
    if (y > 0u) { let delta = row - previous; dy = vec2f(min(dy.x, min(min(delta.x, delta.y), min(delta.z, delta.w))), max(dy.y, max(max(delta.x, delta.y), max(delta.z, delta.w)))); }
    previous = row;
  }
`;

// Isolated candidate only. Ordinary packet/frame updates do not yet own tables.
export function appendPointTraceSummaries(input) {
  if (!(input instanceof Float32Array) || ![3, 4].includes(input[0]) || !input.every(Number.isFinite)) throw TypeError('Point summary packet');
  const descriptors = [input[15]];
  const actor = descriptors[0];
  if (!Number.isSafeInteger(actor) || actor < 16 || actor + 40 > input.length) throw RangeError('Point descriptor');
  const actorEnd = actor + 40 + input[actor + 11] * input[actor + 15];
  if (input[0] === 4) {
    const camera = input[actor + 37];
    if (!Number.isSafeInteger(camera) || camera !== actorEnd || camera + 40 > input.length) throw RangeError('Point camera descriptor');
    descriptors.push(camera);
  }
  const last = descriptors.at(-1);
  if (input.length !== last + 40 + input[last + 11] * input[last + 15]) throw RangeError('Point packet extent');
  const tables = [];
  let count = input.length;
  for (const d of descriptors) {
    if (!Number.isSafeInteger(d) || d < 16 || d + 40 > input.length) throw RangeError('Point descriptor');
    const width = input[d + 11], height = input[d + 15], start = input[d + 2];
    if (!Number.isSafeInteger(start) || start !== d + 40 || start + width * height > input.length
      || input[d + 32] !== 1 || input[d + 33] !== 3855 || !(input[d + 36] > 0)
      || input[d + 34] !== 0 || input[d + 35] !== 0) throw RangeError('Point summary source contract');
    const table = buildPointTraceSummary(input.slice(start, start + width * height), width, height);
    count = Math.ceil(count / 4) * 4;
    if (Math.fround(count) !== count || count + table.length > 33554432) throw RangeError('Point summary GPU budget');
    tables.push({ d, offset: count, table });
    count += table.length;
  }
  const output = new Float32Array(count);
  output.set(input);
  for (const { d, offset, table } of tables) {
    output[d + 34] = offset; output[d + 35] = 6;
    output.set(table, offset);
  }
  return output;
}

export function installPointTraceSummary(source) {
  const start = source.indexOf('  let data = u32(globalRelief[d + 2u]);\n  var dx =');
  const end = source.indexOf('  // Bilinear derivatives', start);
  if (start < 0 || end < 0 || source.indexOf('  let data = u32(globalRelief[d + 2u]);\n  var dx =', start + 1) >= 0
    || source.includes('point-trace-summary')) throw Error('Point trace summary canonical anchor');
  const original = source.slice(start, end);
  if (original !== REDUCTION) throw Error('Point trace summary reduction policy');
  return source.slice(0, start) + `  // point-trace-summary: exact generation-owned f32 reductions, no new ray bound.
  let raw = globalRelief[d + 34u];
  let tableCount = (size.x - 3u) * (size.y - 3u) * 6u;
  let available = arrayLength(&globalRelief);
  if (!(raw > 0.0 && raw == floor(raw) && raw <= f32(available))
      || globalRelief[d + 35u] != 6.0) { return vec3f(-1.0, 0.0, 0.0); }
  let offset = u32(raw);
  if (tableCount > available - offset) { return vec3f(-1.0, 0.0, 0.0); }
  let summary = offset + (first.y * (size.x - 3u) + first.x) * 6u;
  let heights = vec2f(globalRelief[summary], globalRelief[summary + 1u]);
  let dx = vec2f(globalRelief[summary + 2u], globalRelief[summary + 3u]);
  let dy = vec2f(globalRelief[summary + 4u], globalRelief[summary + 5u]);
` + source.slice(end);
}
