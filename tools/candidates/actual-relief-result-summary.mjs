/** Bounded diagnostic over raw GPU result words; never edits captured inputs. */
export function summarizeActualReliefRows({ words, rays, pixelIds }) {
  if (!(words instanceof Uint32Array) || !(rays instanceof Float32Array) || !(pixelIds instanceof Uint32Array)
    || words.length % 4 || words.length < 4 || words.length > 65536 * 4
    || rays.length !== words.length * 2 || pixelIds.length !== words.length / 2) throw Error('Replay result ABI');
  const values = new Float32Array(words.buffer, words.byteOffset, words.length);
  const histogram = {}, tails = [];
  let hits = 0, totalQueries = 0, maxQueries = 0, tailQueries = 0, tailHits = 0;
  for (let index = 0; index < values.length / 4; index++) {
    const distance = values[index * 4], queries = values[index * 4 + 1];
    if (!Number.isFinite(distance) || !Number.isInteger(queries) || queries < 0 || queries > 1000000
      || values[index * 4 + 3] !== 1234) throw Error('Invalid GPU replay row: ' + index);
    if (distance > 0) hits++;
    totalQueries += queries; maxQueries = Math.max(maxQueries, queries);
    const bucket = queries === 0 ? '0' : queries <= 8 ? '1-8' : queries <= 32 ? '9-32' : queries <= 128 ? '33-128' : '>128';
    histogram[bucket] = (histogram[bucket] || 0) + 1;
    if (queries > 128) {
      tailQueries += queries; if (distance > 0) tailHits++;
      const origin = Array.from(rays.subarray(index * 8, index * 8 + 3));
      const direction = Array.from(rays.subarray(index * 8 + 4, index * 8 + 7));
      if (![...origin, ...direction].every(Number.isFinite)) throw Error('Invalid captured ray');
      tails.push({ index, pixel: Array.from(pixelIds.subarray(index * 2, index * 2 + 2)), distance, queries, origin, direction });
    }
  }
  tails.sort((a, b) => b.queries - a.queries || a.index - b.index);
  return { rays: values.length / 4, hits, totalQueries, maxQueries, histogram,
    tail: { count: tails.length, hits: tailHits, misses: tails.length - tailHits,
      queries: tailQueries, queryShare: totalQueries ? tailQueries / totalQueries : 0,
      topCases: tails.slice(0, 128), omitted: Math.max(0, tails.length - 128) } };
}
