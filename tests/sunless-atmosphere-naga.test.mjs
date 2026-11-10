import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useSunlessAtmosphere } from '../shaders/webgpu/sunless-atmosphere.mjs';
import { createHistoricalRgbProvider } from './helpers/historical-rgb-provider.mjs';

const validator = fileURLToPath(new URL('../native/target/debug/wgsl-validate' + (process.platform === 'win32' ? '.exe' : ''), import.meta.url));
test('candidate scalar branches validate inside complete dry and wet RGB render passes',
  { skip: existsSync(validator) ? false : 'Existing standalone Naga validator unavailable' }, async () => {
    const h = await loadRayTransport('direct');
    const ray = createHistoricalRgbProvider(h);
    let checked = 0;
    for (const primaryWater of [false, true]) for (const pass of ['monolithic', 'direct', 'glass', 'specular', 'glossy', 'indirect', 'atmosphere']) {
      const original = h.manifest.buildRayPassWGSL(ray, pass, {
        maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater,
        cloudTransport: false, cooperativeAtmosphere: false,
      });
      if (!/\bfn integrateAtmosphereSegment(?:At)?\(/.test(original)) continue;
      const source = useSunlessAtmosphere(original, h.builder.functionRange);
      const result = spawnSync(validator, [], { input: source, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error); assert.equal(result.status, 0, `${pass}/${primaryWater}\n${result.stderr}`);
      checked++;
    }
    assert.ok(checked >= 10, 'Nonvacuous complete render-pass coverage required');
  });
