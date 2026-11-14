import { createHash } from 'node:crypto';

const pin = 'd53dce1165f36a7d60e950caf4454833975a20d504439a5f5d018b1cec5e745f';
const declarations = `var<private> pointStatsMemoValid: bool;
var<private> pointStatsMemoKey: vec3u;
var<private> pointStatsMemoDx: vec2f;
var<private> pointStatsMemoDy: vec2f;
var<private> pointStatsMemoHeights: vec2f;
`;

/** OFF research candidate. Read-only descriptor/node data must remain immutable
 * throughout an invocation. WGSL private state never survives a dispatch. */
export function memoizePointStatistics(source, selector) {
  if (typeof source !== 'string' || typeof selector?.functionRange !== 'function'
    || typeof selector?.maskStageComments !== 'function') throw TypeError('WGSL source and selector required');
  const syntax = selector.maskStageComments(source);
  if (/\bpointStatsMemo\w*\b/.test(syntax)) throw Error('Point statistics memo namespace collision');
  if (!/var\s*<\s*storage\s*,\s*read\s*>\s+globalRelief\s*:/.test(syntax)) {
    throw Error('Immutable relief storage required');
  }
  const name = 'globalReliefPointLocalTrace';
  const matches = [...syntax.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
  if (matches.length !== 1) throw Error('Canonical local statistics function drift');
  const range = selector.functionRange(source, name);
  if (matches.length !== 1 || !range || range.start !== matches[0].index
    || !Number.isSafeInteger(range.end) || range.end > source.length
    || range.end <= range.start || source.slice(range.start, range.end) !== range.text
    || createHash('sha256').update(range.text).digest('hex') !== pin) {
    throw Error('Canonical local statistics function drift');
  }
  const begin = range.text.indexOf('  var dx = vec2f(1e30, -1e30);');
  const end = range.text.indexOf('  // Bilinear derivatives', begin);
  if (begin < 0 || end <= begin) throw Error('Canonical reduction boundaries missing');
  const reduction = range.text.slice(begin, end);
  const replacement = `  let pointStatsMemoCurrent = vec3u(d, first.x, first.y);
  if (!pointStatsMemoValid || any(pointStatsMemoKey != pointStatsMemoCurrent)) {
${reduction}    pointStatsMemoDx = dx;
    pointStatsMemoDy = dy;
    pointStatsMemoHeights = heights;
    pointStatsMemoKey = pointStatsMemoCurrent;
    pointStatsMemoValid = true;
  }
  let dx = pointStatsMemoDx;
  let dy = pointStatsMemoDy;
  let heights = pointStatsMemoHeights;
`;
  const changed = range.text.slice(0, begin) + replacement + range.text.slice(end);
  return declarations + source.slice(0, range.start) + changed + source.slice(range.end);
}
