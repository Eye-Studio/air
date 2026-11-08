import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {buildIndirectRenderTickFixture} from '../tools/indirect-render-tick-gpu.mjs';
import {compareIndirectEnergyGpu} from '../tools/indirect-energy-gpu.mjs';
import {gunzipSync} from 'node:zlib';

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

test('actual GPU path bodies advance at frozen time while the time-only negative control fails', async () => {
  const base = new URL('../docs/evidence/indirect-render-tick-20261109/', import.meta.url);
  const fixture = await buildIndirectRenderTickFixture();
  const report = JSON.parse(await readFile(new URL('report.json', base)));
  assert.equal(report.sourceSha256, createHash('sha256').update(fixture.source).digest('hex'));
  assert.deepEqual(report.expected, fixture.expected);
  assert.deepEqual(report.errors, []);
  for (const [name, source] of [['current', fixture.source], ['time-only-control', fixture.mutant]]) {
    assert.equal(await readFile(new URL(name + '.wgsl', base), 'utf8'), source);
    const bytes = await readFile(new URL(name + '.bin', base));
    const values = Array.from(new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
    assert.deepEqual(values, report.planes[name].values);
    assert.equal(compareIndirectEnergyGpu(values, fixture.expected), name === 'current');
  }
});

test('selected clean build uses the actual GPU-checked functions and retains authentic validation logs', async () => {
  const base = new URL('../docs/evidence/indirect-render-tick-20261109/', import.meta.url);
  const selection = JSON.parse(await readFile(new URL('selection.json', base)));
  const build = JSON.parse(await readFile(new URL('selected-build-info.json', base)));
  assert.equal(selection.revision, '38d29799d9e5dff6bebc4818835d44f8a4d06dae');
  assert.equal(build.revision, selection.revision); assert.equal(build.dirty, false);
  const gpu = await readFile(new URL('current.wgsl', base), 'utf8');
  for (const [name, hash] of Object.entries(selection.functions)) {
    const body = builder.functionRange(gpu, name).text;
    assert.equal(createHash('sha256').update(body).digest('hex'), hash);
  }
  const logs = {};
  for (const [name, pin] of Object.entries(selection.pins)) {
    assert.match(name, /^[a-z-]+\.log\.gz$/);
    const bytes = await readFile(new URL(name, base));
    assert.equal(bytes.length, pin.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    const raw = gunzipSync(bytes);
    assert.equal(raw.length, pin.rawBytes);
    assert.equal(createHash('sha256').update(raw).digest('hex'), pin.rawSha256);
    logs[name] = raw.toString();
  }
  assert.match(logs['root-node-final.log.gz'], /pass 5473\b/);
  assert.match(logs['root-node-final.log.gz'], /fail 0\b/);
  assert.match(logs['selected-node-final.log.gz'], /pass 3219\b/);
  assert.match(logs['selected-node-final.log.gz'], /fail 0\b/);
  assert.match(logs['selected-native-test.log.gz'], /test result: ok\. 1 passed; 0 failed/);
});

test('render tick release is delivered and geographic preparation is actually cached', async () => {
  const base = new URL('../docs/evidence/indirect-render-tick-20261109/', import.meta.url);
  const run = JSON.parse(await readFile(new URL('deployment.json', base)));
  const web = JSON.parse(await readFile(new URL('public-verification.json', base)));
  assert.equal(run.id, 42536138987); assert.equal(run.conclusion, 'success');
  assert.equal(run.revision, '38d29799d9e5dff6bebc4818835d44f8a4d06dae');
  assert.equal(web.revision, run.revision);
  for (const id of [128900745541, 128901558472])
    assert.equal(run.jobs.find(job => job.id === id)?.conclusion, 'success');
  assert.ok(web.bundles.some(bundle => bundle.name === 'app.116d5ccb43.js'));
  const log = gunzipSync(await readFile(new URL('build-job.log.gz', base))).toString();
  for (const stage of ['terrain', 'imagery', 'imagery-lod', 'imagery-detail'])
    assert.match(log, new RegExp('\\[' + stage + ' [^\\n]+RUN [^\\n]+\\r?\\n[^\\n]+CACHED'));
});
