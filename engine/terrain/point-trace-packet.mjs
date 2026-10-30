import { buildPointTraceSummary } from './point-trace-summary.mjs';

/** Derive one owned GPU generation; callers publish nodes and tables together. */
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
    if (![width, height].every(n => Number.isInteger(n) && n >= 3 && n <= 1025)) throw RangeError('Point summary dimensions');
    // Such fields cannot enter the canonical 4x4 local-bound path.
    if (width === 3 || height === 3) continue;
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
