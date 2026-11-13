import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildActorPlateauTrace as build } from '../shaders/webgpu/actor-plateau-trace.mjs';
import { specializePointPairReliefSource } from '../shaders/webgpu/point-pair-relief-source.mjs';

const { ray, builder, manifest } = await loadRayTransport('direct');
const range = builder.functionRange, source = ray.createGlobalReliefWGSL();
const result = build(source, range);
test('only adds guarded v4 trace shortcut; original field and marcher are untouched', () => {
  const added = range(result, 'actorPlateauTrace');
  const call = '      if (distance <= 1.0 && cameraDistance <= 1.0) {\n'
    + '        let plateau = actorPlateauTrace(pos, rd, tangentSpeed, d);\n'
    + '        if (plateau.w == 1.0) { return plateau; }\n      }\n';
  const restored = (result.slice(0, added.start) + result.slice(added.end + 1)).replace(call, '');
  assert.equal(restored, source);
  const trace = range(result, 'globalReliefTraceSample').text;
  assert.ok(trace.indexOf(call) > trace.indexOf('let cameraDistance ='));
  assert.ok(trace.indexOf(call) < trace.indexOf('if (distance <= 1.0 && cameraDistance > 1.0)'));
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'intersectGlobalReliefDistance', 'globalReliefNormal'])
    assert.equal(range(result, name).text, range(source, name).text);
  const body = added.text;
  assert.match(body, /all\(lower > vec2f\(frame.up.w \+ 0.125\)\)/);
  assert.match(body, /all\(upper < last - vec2f\(frame.up.w \+ 0.125\)\)/);
  assert.match(body, /local.z == 1.0/);
  assert.match(body, /moat >= 1.0 && moat <= 64.0 && moat == floor\(moat\)/);
  assert.match(body, /globalReliefPointLocalTrace\(d, pos, rd, abs\(field\) \/ rate \* rdLen\)/);
  assert.doesNotMatch(body, /texture|@binding|\bloop\b|globalRelief\[[^\]]+\]\s*=/);
});
test('rejects drift, duplicate declarations, invalid ranges and repeated application', () => {
  assert.throws(() => build(result, range), /Fresh/);
  assert.throws(() => build(source, () => null), /range drift/);
  assert.throws(() => build(source, (s, n) => ({ ...range(s, n), end: range(s, n).end + 1 })), /range drift/);
  for (const name of ['globalReliefField', 'globalReliefPointLocalTrace', 'pointHeightCoordinate', 'globalReliefPointActorMask',
    'globalReliefDirection', 'globalReliefRadialAltitude', 'globalReliefPointVector', 'globalReliefIntervalProduct', 'globalReliefLatLon']) {
    const fn = range(source, name).text;
    assert.throws(() => build(source.replace(fn, fn.replace('{', '{\n// drift')), range), /policy drift/);
    assert.throws(() => build(source + '\n' + fn, range), /range drift/);
  }
});
test('Naga validates actual atmosphere module with the OFF shortcut', t => {
  const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
  if (!existsSync(validator)) { t.skip('WGSL validator unavailable'); return; }
  const code = manifest.buildRayPassWGSL(manifest.createRuntimeRaySourceProvider(ray), 'atmosphere', {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    cloudTransport: false, lineLighting: true, pruneStageFunctions: false,
  });
  for (const input of [code, specializePointPairReliefSource(code, range)]) {
    const output = spawnSync(validator, [], { input: build(input, range), encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.ifError(output.error); assert.equal(output.status, 0, output.stdout + output.stderr);
  }
});
