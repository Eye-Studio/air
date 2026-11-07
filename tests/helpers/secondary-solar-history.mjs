import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const compact = source => source.replace(/\s+/g, '');
const baseline = JSON.parse(readFileSync(new URL('../fixtures/scene-body-query-baseline.json', import.meta.url), 'utf8'));
const start = baseline.shading.indexOf('fn secondaryBounceRadiance(');
const end = baseline.shading.indexOf('\nfn pathMixBits(', start);
assert.ok(start >= 0 && end > start);
const previous = compact(baseline.shading.slice(start, end));
const oldBlock = compact(`
  if (u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
  var sunVisible = 0.0;
  if (sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
`);
const newBlock = compact(`
  var sunVisible = 0.0;
  if (u.atmosphereParams.x > 0.5 && u.sunDirIntensity.w > 0.001 && sunDiff > 0.0001) {
    sunVisible = indirectSunVisibility(pos, h.normal, sunDir);
  }
  // Extinction cannot contribute when this bounce has no direct solar light.
  if (sunVisible != 0.0 && u.atmosphereParams.z > 0.5) {
    sunColor = sunAtmosphereColor(pos);
  }
`);
assert.equal(previous.split(oldBlock).length, 2);
const current = previous.replace(oldBlock, newBlock);

// Exact whole-function inverse; never repin the independent historical hashes.
export function restoreSecondarySolarHistory(source) {
  const text = compact(source);
  assert.ok(text.split(current).length <= 2, 'Duplicate secondary solar fragment');
  return text.replace(current, previous);
}
