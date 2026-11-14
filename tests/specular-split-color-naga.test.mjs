import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const validator = fileURLToPath(new URL('../native/target/debug/wgsl-validate' +
  (process.platform === 'win32' ? '.exe' : ''), import.meta.url));

test('all five complete split-color stages pass standalone Naga; no GPU execution',
  { skip: existsSync(validator) ? false : 'Build existing wgsl-validate binary first' }, async () => {
    const h = await loadRayTransport('specular');
    for (const lineLighting of [false, true]) {
    const graph = h.manifest.buildSpecularTransportWGSL(
      h.manifest.createRuntimeRaySourceProvider(h.ray), {
        maxSpheres: 32, worldGeometry: false, primaryWater: false,
        lineLighting, globalSupportStep: false, dryWaterSource: true,
        specularStorage: 'split-color-v1',
      });
    const files = Object.entries(graph.files);
    assert.equal(files.length, 5);
    for (const [name, source] of files) {
      assert.match(source, /SpecularSplitScratch/, 'Must validate candidate, not canonical fallback');
      const result = spawnSync(validator, [], {
        input: source, encoding: 'utf8', timeout: 30000, windowsHide: true,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${name}/lineLighting=${lineLighting}\n${result.stderr}`);
    }
    }
  });
