import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { buildResumableReliefFixture } from '../tools/resumable-relief-fixture.mjs';
import { RELIEF_INTERVAL_WGSL } from '../tools/candidates/relief-interval-wgsl.mjs';
import { createReliefRangeV4CoreHelpers } from '../tools/candidates/relief-range-v4-core.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const base = await buildResumableReliefFixture();
const { builder } = await loadRayTransport('specular');
const helpers = createReliefRangeV4CoreHelpers(base.sources[0], builder.functionRange);
test('actor-core extension checks camera projection before accepting the v4 zero-mask shortcut', () => {
  assert.match(helpers, /globalRelief\[0\]!=3.0&&globalRelief\[0\]!=4.0/);
  assert.match(helpers, /cameraCoords=reliefRangeCoordinate\(cameraFrame,p\)/);
  assert.ok(helpers.indexOf('if(!reliefRangeValid(cameraCoords.xy)') < helpers.lastIndexOf('return reliefRangeField(frame,coords,altitude)'));
  assert.match(helpers, /lower<=vec2f\(frame.up.w\+0.125\)/);
  assert.match(helpers, /!reliefRangeValid\(vec2f\(cameraFrame.up.w\)\)/);
  assert.match(helpers, /!reliefRangeValid\(cameraFrame.projection.zw\)/);
  assert.throws(() => createReliefRangeV4CoreHelpers(base.sources[0].replace('return smoothstep(0.0, moat, length(outside));', 'return 1.0;'), builder.functionRange), /drift/);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('v4 helper integration passes real Naga, not sampled or portable interval acceptance', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const prefix = base.sources[0].slice(0, base.sources[0].indexOf('struct RayCase'));
  const entry = `struct RayCase {origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<storage,read> cases:array<RayCase>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4f>;
@compute @workgroup_size(32) fn checkMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&cases)){return;}
 let p=reliefRangePosition(cases[id.x].origin.xyz,cases[id.x].direction.xyz,vec2f(0.,1.));
 let frame=globalReliefPointFrame();
 results[id.x]=vec4f(reliefRangeLoopField(frame,reliefRangeCoordinate(frame,p),reliefRangeAltitude(p),p),0.,1.);
}`;
  const result = spawnSync(validator, [], { input: prefix + RELIEF_INTERVAL_WGSL + helpers + entry, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stdout + result.stderr);
});
