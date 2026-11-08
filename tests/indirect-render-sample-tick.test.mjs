import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const {ray, builder, manifest} = await loadRayTransport('glass');
const source = ray.createRayShadingWGSL({physicalIndirect: true, renderSampleTick: true});
const text = builder.functionRange(source, 'pathIndirect').text;
const start = text.indexOf('  var tick =');
const end = text.indexOf('  var indirect =', start);
const tickBody = text.slice(start, end).replace(/\bvar\b/g, 'let').replace(/(\d+)u\b/g, '$1') + '\nreturn tick;';
const evaluate = new Function('u', 'uTime', 'u32', 'floor', 'max', tickBody);
const tick = (serial, time) => evaluate({prevCamUp: {w: serial}}, () => time, x => x >>> 0, Math.floor, Math.max);

test('render serial advances stochastic indirect samples even with frozen simulation time', () => {
  assert.deepEqual([1, 2, 3, 4].map(serial => tick(serial, 0)), [0, 1, 2, 3]);
  assert.equal(tick(6, 1 / 240), 5);
  assert.equal(tick(6, 1000), 5);
  assert.equal(tick(16777215, 0), 16777214);
  for (const time of [0, 1 / 120, 1, 23.5]) assert.equal(tick(0, time), Math.floor(time * 60));
});

test('only staged indirect opts into the rendered-frame sampling contract', () => {
  const params = {maxSpheres: 32, worldGeometry: true, primaryWater: false};
  assert.match(manifest.buildRayPassWGSL(ray, 'indirect', params), /u\.prevCamUp\.w >= 1\.0/);
  for (const pass of ['direct', 'glass', 'specular', 'glossy', 'atmosphere'])
    assert.doesNotMatch(manifest.buildRayPassWGSL(ray, pass, params), /tick = u32\(u\.prevCamUp\.w\)/);
  assert.doesNotMatch(ray.createRayShadingWGSL({physicalIndirect: true}), /tick = u32\(u\.prevCamUp\.w\)/);
  assert.throws(() => ray.createRayShadingWGSL({renderSampleTick: 1}), /boolean/);
});
