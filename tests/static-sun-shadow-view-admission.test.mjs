import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStaticSunShadowFrame } from '../engine/render/static-sun-shadow-frame.mjs';
import { packStaticSunShadowReceiver } from '../engine/render/static-sun-shadow-receiver.mjs';

const source = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
function between(start, end) {
  assert.equal(source.split(start).length, 2, `Unique source boundary: ${start}`);
  const offset = source.indexOf(start);
  const limit = source.indexOf(end, offset + start.length);
  assert.ok(limit > offset, `Missing source boundary: ${end}`);
  return source.slice(offset, limit);
}
const draw = between('      drawRigidSurfaces(draws,viewport,view){', '      drawRocketPlume(');
const receiver = between('    function sunReceiver(view,volume,viewFrame){', '    const rigidTextures');
const demand = between('    function ensureForestSunMap(viewFrame,commandEncoder,view){', '    function sunReceiver(');
const reset = '        staticSunPass?.beginFrame();staticSunSnapshot=null;';
assert.equal(source.split(reset).length, 2);

function fixture() {
  const frame = { enableSun: 1, enableShadows: 1, sunDir: { x: 0, y: 1, z: 0 }, proCharacterOutput: {} };
  const maps = [], draws = [];
  const mapView = {};
  const staticSunPass = {
    beginFrame() {},
    encode(encoder, { geometry, frame: projection }) {
      maps.push({ encoder, geometry, projection });
      return { ...projection, view: mapView };
    },
  };
  const caster = { anchor: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    bounds: { min: [-1, 0, -1], max: [1, 4, 1] }, geometry: [{}] };
  const env = {
    grassPass:null,cascadedSunShadows:false,
    frame, staticSunPass, staticSunCaster: caster, encoder: {},
    window: { EngineStaticSunShadow: { frame: createStaticSunShadowFrame, receiver: packStaticSunShadowReceiver } },
    rigidPass: { encode(encoder, mesh, options) { draws.push(options.sunShadow); } },
    targets: { state: {}, copyMetricDepthForCharacter: () => ({}) },
  };
  // Execute production admission, receiver packing and frame reset, not copied policy.
  const host = new Function(...Object.keys(env), `let staticSunSnapshot=null;\n${demand}\n${receiver}
    return {${draw}beginFrame(){${reset}}};`)(...Object.values(env));
  const view = { renderOrigin: { x: 0, y: 0, z: 0 }, camPos: { x: 0, y: 0, z: 0 } };
  return { maps, draws, caster, mapView, beginFrame: () => host.beginFrame(),
    draw(sun, shadows = 1, list = [{ mesh: {}, frame: new Float32Array(104) }]) {
      Object.assign(frame, { enableSun: sun, enableShadows: shadows });
      host.drawRigidSurfaces(list, { x: 0, y: 0, width: 1, height: 1 }, view);
    } };
}

test('first Sun-off view uses absent-map fallback; later Sun-on view builds an enabled map', () => {
  const f = fixture(); f.beginFrame(); f.draw(0);
  assert.equal(f.maps.length, 0);
  assert.equal(f.draws[0], undefined);
  f.draw(1);
  assert.equal(f.maps.length, 1);
  assert.equal(f.maps[0].projection.enabled, true);
  assert.equal(f.maps[0].geometry, f.caster.geometry);
  assert.equal(f.draws[1].receiver[32], 1);
  assert.equal(f.draws[1].view, f.mapView);
});

test('Sun-on then Sun-off retains one map but disables the second receiver', () => {
  const f = fixture(); f.beginFrame(); f.draw(1); f.draw(0);
  assert.equal(f.maps.length, 1);
  assert.deepEqual(f.draws.map(s => s.receiver[32]), [1, 0]);
});

test('both Sun-off, shadows-off and empty draw lists never build a map', () => {
  const f = fixture(); f.beginFrame(); f.draw(0); f.draw(0); f.draw(1, 0); f.draw(1, 1, []);
  assert.equal(f.maps.length, 0);
  assert.deepEqual(f.draws, [undefined, undefined, undefined]);
});

test('shadow toggle admits later view and a map is generated only once per frame', () => {
  const f = fixture(); f.beginFrame(); f.draw(1, 0); f.draw(1); f.draw(1); f.draw(1, 0);
  assert.equal(f.maps.length, 1);
  assert.equal(f.draws[0], undefined);
  assert.deepEqual(f.draws.slice(1).map(s => s.receiver[32]), [1, 1, 0]);
  f.beginFrame(); f.draw(0);
  assert.equal(f.draws.at(-1), undefined);
  assert.equal(f.maps.length, 1);
  f.draw(1); f.draw(1);
  assert.equal(f.maps.length, 2);
  assert.equal(f.draws.at(-1).receiver[32], 1);
});
