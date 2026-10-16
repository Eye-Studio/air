import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

test('shadow controls preserve the release line radiometry and all ordinary arithmetic', () => {
  const window = {};
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-line-lights.js', import.meta.url), 'utf8'), {window});
  const source = window.EngineShaderChunks.webgpuRay.createRayLineLightShadingWGSL();
  const start = source.indexOf('fn lineLightIrradiance(');
  const body = source.slice(start, source.indexOf('\n}', start) + 2);
  assert.match(body, /allowShadows > 0\.5 && u\.flags0\.y >= 0\.5/);
  assert.equal((body.match(/if \(visibility > 0\.0\)/g) ?? []).length, 2);
  const prior = body.replace('allowShadows > 0.5 && u.flags0.y >= 0.5', 'allowShadows > 0.5').replace(
    `        visibility = sphereLineLightVisibilityAnalytic(pos, a, b);
        if (visibility > 0.0) {
          visibility = visibility * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
        }
        if (visibility > 0.0) {
          visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);
        }`,
    `        visibility = sphereLineLightVisibilityAnalytic(pos, a, b) * boxLineLightVisibilityAnalytic(pos, normal, a, b, physicalRadius);
        visibility = visibility * characterLineLightVisibilityAnalytic(pos, normal, a, b);`);
  // Release baseline differs from primary: it already uses Lambert width/pi.
  assert.equal(createHash('sha256').update(prior).digest('hex'),
    'af4e029f2b83f4107f26c5f2e20ecaaa9e551f86b0b093b6edf286e122483a10');
  assert.ok(body.includes('min(2.0 * physicalRadius * ndotl * integral / 3.14159265359, 1.0)'));
});
