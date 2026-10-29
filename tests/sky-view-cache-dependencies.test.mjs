import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder } = await loadRayTransport('direct');
const owner = readFileSync(new URL('../rhi/webgpu-sky-frame.js', import.meta.url), 'utf8');
const expected = new Map([
  ['camPosFov.xyz', [4, 5, 6]], ['bodyCenterRadius.xyz', [56, 57, 58]],
  ['bodyCenterRadius.w', [59]], ['characterParams.y', [89]],
  ['sunDirIntensity.xyz', [40, 41, 42]], ['sunDirIntensity.w', [43]],
  ['atmosphereParams.z', [46]], ['atmosphereParams.w', [47]], ['atmosphereColor.x', [48]],
]);

test('cache key covers the actual selected producer closure, with and without global relief', () => {
  const indices = JSON.parse(owner.match(/const skyUniformIndices = (\[[^;]+\]);/)[1]);
  assert.deepEqual([...indices].sort((a, b) => a - b), [...expected.values()].flat().sort((a, b) => a - b));
  for (const globalRelief of [false, true]) {
    const base = manifest.buildRayPassWGSL(ray, 'direct', {
      maxSpheres: 1, worldGeometry: true, primaryWater: false,
      globalRelief, cloudTransport: false, pruneStageFunctions: false,
    });
    const producer = ray.createSkyViewLutProducerWGSL(base);
    const names = [...producer.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]);
    const bodies = names.map(name => builder.functionRange(producer, name).text).join('\n');
    const reads = new Set([...bodies.matchAll(/\bu\.([A-Za-z][A-Za-z0-9_]*)\.([xyzw]+)/g)]
      .map(match => `${match[1]}.${match[2]}`));
    assert.deepEqual([...reads].sort(), [...expected.keys()].sort());
    assert.doesNotMatch(bodies, /\bu\.[A-Za-z][A-Za-z0-9_]*\s*[,;)]/,
      'whole-vector reads need a deliberate cache-key update');
    assert.doesNotMatch(bodies, /\b(?:let|var)\s+\w+\s*=\s*u\s*;/,
      'uniform aliases need explicit dependency tracking');
    const resources = [...producer.matchAll(/@group\(0\)\s*@binding\(\d+\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:/g)]
      .map(match => match[1]).filter(name => new RegExp(`\\b${name}\\b`).test(bodies));
    assert.deepEqual(resources.sort(), ['u', 'terrainPatch', ...(globalRelief ? ['globalRelief'] : [])].sort(),
      'new storage, sampled texture or sampler reads need explicit invalidation');
    assert.match(bodies, /terrainPatch\[/);
    assert.equal(/globalRelief\[/.test(bodies), globalRelief);
  }
});

test('host snapshots after uniform packing and publishes only after actual submit', () => {
  const host = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const draw = host.slice(host.indexOf('      drawView(view)'), host.indexOf('      async prepareRocketPlume'));
  assert.ok(draw.indexOf('writeWebGPUUniforms({') < draw.indexOf('setSkyViewInputs?.('));
  assert.ok(draw.indexOf('setSkyViewInputs?.(') < draw.indexOf('targets.dispatchProRender('));
  const submit = host.slice(host.indexOf('try { device.queue.submit([encoder.finish()]); }'));
  assert.match(submit, /catch \(error\) \{[^\n]*abortSkyFrame\?\.\(encoder\); throw error; \}\s+proPipelines.afterSkyFrameSubmit\?\.\(encoder\);/);
});
