import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function api() {
  const context = vm.createContext({ window: {}, URLSearchParams });
  vm.runInContext(readFileSync(new URL('../env/browser/scene-location.js', import.meta.url), 'utf8'), context);
  return context.window.EngineSceneLocation;
}

const earth = { scene: 'earth' };
const ok = '?spawnLat=46.5&spawnLon=9.5&globalRelief=1';

test('absent or camera-only search yields null without browser IO', () => {
  const parse = api().parse;
  assert.equal(parse('', earth), null);
  assert.equal(parse('?scene=earth&globalRelief=1', earth), null);
  assert.equal(parse('?geoLat=23&geoLon=0&geoHeight=10000&globalRelief=1', earth), null);
});

test('valid poles and wrapped longitude freeze authored degrees', () => {
  const parse = api().parse;
  for (const [q, lat, lon] of [
    ['?spawnLat=90&spawnLon=0&globalRelief=1', 90, 0],
    ['?spawnLat=-90&spawnLon=180&globalRelief=1', -90, -180],
    ['?spawnLat=46.5&spawnLon=369.5&globalRelief=1', 46.5, 9.5],
    ['?spawnLat=0&spawnLon=-540&globalRelief=1', 0, -180],
  ]) {
    const loc = parse(q, earth);
    assert.equal(loc.latDeg, lat);
    assert.equal(loc.lonDeg, lon);
    assert.ok(Object.isFrozen(loc));
  }
  const loc = parse(ok, earth);
  assert.throws(() => { loc.latDeg = 0; });
  assert.equal(loc.latDeg, 46.5);
});

test('empty missing duplicate NaN infinite out-of-range and mode gates fail closed', () => {
  const parse = api().parse;
  const reject = /Scene location/;
  for (const q of [
    '?spawnLat=23&globalRelief=1',
    '?spawnLon=0&globalRelief=1',
    '?spawnLat=&spawnLon=0&globalRelief=1',
    '?spawnLat=23&spawnLon=%20&globalRelief=1',
    '?spawnLat=23&spawnLat=24&spawnLon=0&globalRelief=1',
    '?spawnLat=23&spawnLon=0&spawnLon=1&globalRelief=1',
    '?spawnLat=NaN&spawnLon=0&globalRelief=1',
    '?spawnLat=0&spawnLon=Infinity&globalRelief=1',
    '?spawnLat=90.1&spawnLon=0&globalRelief=1',
    '?spawnLat=-90.1&spawnLon=0&globalRelief=1',
    '?spawnLat=23&spawnLon=0&globalRelief=',
    '?spawnLat=23&spawnLon=0&globalRelief=0',
    '?spawnLat=23&spawnLon=0&globalRelief=1&globalRelief=1',
  ]) {
    assert.throws(() => parse(q, earth), reject);
  }
  assert.throws(() => parse(ok, { scene: 'orbit' }), reject);
  assert.throws(() => parse(ok, { scene: 'lab-room' }), reject);
  assert.throws(() => parse(ok, { scene: 'lake' }), reject);
  assert.throws(() => parse(ok, { scene: 'earth', rocketMission: true }), reject);
  assert.throws(() => parse(ok, {}), reject);
});

test('Earth, Rocket and Orbit enable the same planetary relief without URL flags', () => {
  const { parse, reliefPolicy } = api();
  const enabled = reliefPolicy('', earth);
  assert.equal(enabled.global, true); assert.equal(enabled.fine, true);
  assert.equal(enabled.point, true);
  assert.ok(Object.isFrozen(enabled));
  assert.equal(parse('?spawnLat=23&spawnLon=0', earth).latDeg, 23);
  for (const options of [{ scene: 'orbit' }, { scene: 'earth', rocketMission: true }]) {
    const policy = reliefPolicy('', options);
    assert.equal(policy.global, true); assert.equal(policy.fine, true);
    assert.equal(policy.point, true);
    assert.equal(reliefPolicy('?globalRelief=0', options).global, false);
    assert.equal(reliefPolicy('?fineRelief=0', options).fine, false);
    assert.equal(reliefPolicy('?pointRelief=0', options).point, false);
  }
  for (const options of [{ scene: 'lab-room' }, { scene: 'lake' }]) {
    const policy = reliefPolicy('', options);
    assert.equal(policy.global, false); assert.equal(policy.fine, false);
    assert.equal(policy.point, false);
  }
  assert.equal(reliefPolicy('?globalRelief=1', {scene:'lab-room'}).global, false);
  assert.equal(reliefPolicy('?globalRelief=1', {scene:'orbit'}).global, true);
  assert.equal(reliefPolicy('?globalRelief=0', earth).fine, false);
  assert.equal(reliefPolicy('?fineRelief=0', earth).global, true);
  assert.equal(reliefPolicy('?fineRelief=0', earth).fine, false);
  assert.equal(reliefPolicy('?fineRelief=0', earth).point, false);
  assert.equal(reliefPolicy('?pointRelief=0', earth).fine, true);
  assert.equal(reliefPolicy('?pointRelief=0', earth).point, false);
  for (const search of ['?globalRelief=2', '?fineRelief=', '?fineRelief=1&fineRelief=1', '?pointRelief=2', '?pointRelief=1&pointRelief=1']) {
    assert.throws(() => reliefPolicy(search, earth), /Scene location/);
  }
});
