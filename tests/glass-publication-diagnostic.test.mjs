import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { instrumentSurfacePublication, instrumentDensityParams, tagDensityParameterReturns,
  earlyReturnDensityCapacity, accumulatedDensityParameters, retireProbeResources } from './glass-publication-gpu.mjs';

test('publication diagnostics preserve original failure decision and publication code', () => {
  const source = readFileSync(new URL('../shaders/compute/liquid-surface.wgsl', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const result = instrumentSurfacePublication(source);
  const begin = result.indexOf('  if (i == 0u) {\n    var reasons');
  const end = result.indexOf('  if (failed) {\n    // Invalid controls', begin);
  assert.ok(begin >= 0 && end > begin);
  assert.equal(result.slice(0, begin) + result.slice(end), source);
  assert.match(result.slice(begin, end), /atomicStore\(&surfaceStatus\[3\], reasons\)/);
  assert.doesNotMatch(result.slice(begin, end), /atomicOr|surfacePublished\[/);
  assert.throws(() => instrumentSurfacePublication(''), /anchor/);
  assert.throws(() => instrumentSurfacePublication(source + source), /anchor/);
});

test('density diagnostic preserves all original validation and writes only diagnostic counter3', () => {
  const source = readFileSync(new URL('../shaders/compute/liquid-density.wgsl', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const result = instrumentDensityParams(source);
  const begin = result.indexOf('  if (i < params.count) {\n    var reasons');
  const end = result.indexOf('\n  if (!params_ok())', begin);
  assert.ok(begin >= 0 && end > begin);
  assert.equal(result.slice(0, begin) + result.slice(end + 1), source);
  assert.doesNotMatch(result.slice(begin, end), /atomicOr\(&status\[0\]|committed\[/);
});

test('capacity regression witness changes only equivalent return control flow', () => {
  const source = readFileSync(new URL('../shaders/compute/liquid-density.wgsl', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const regression = earlyReturnDensityCapacity(source);
  assert.equal(accumulatedDensityParameters(regression, 'capacities'), source);
  assert.equal(regression.slice(regression.indexOf('fn scalars_ok()')), source.slice(source.indexOf('fn scalars_ok()')));
  const tagged = tagDensityParameterReturns(regression);
  assert.equal(tagged.sites.length, 23);
  assert.equal(tagged.code.replace(/atomicOr\(&status\[3\], \d+u\); /g, ''), regression);
});

test('diagnostic readbacks retire even when owner disposal rejects after a successful fence', async () => {
  let destroyed = 0;
  const device = { queue: { onSubmittedWorkDone: async () => {} } };
  await assert.rejects(retireProbeResources(device,
    { dispose: async () => { throw new Error('owner'); } }, [{ destroy: () => destroyed++ }]), /retirement/);
  assert.equal(destroyed, 1);
});

test('diagnostic waits for device loss before destroying buffers after a rejected fence', async () => {
  const order = [];
  let resolveLost;
  const device = { queue: { onSubmittedWorkDone: async () => { throw new Error('fence'); } },
    lost: new Promise(resolve => { resolveLost = resolve; }),
    destroy: () => { order.push('device'); resolveLost(); } };
  await assert.rejects(retireProbeResources(device, null, [{ destroy: () => order.push('buffer') }]), /retirement/);
  assert.deepEqual(order, ['device', 'buffer']);
});
