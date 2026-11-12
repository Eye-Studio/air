import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chooseAerialField } from '../engine/render/aerial-field-policy.mjs';

const valid = Object.freeze({ enabled: true, prepared: true, cameraHeight: 10,
  atmosphereThickness: 1, atmosphereEnabled: true, cloudsEnabled: false,
  waterEnabled: false, worldRadius: 6371000, bodyCoverage: 1 });
const choose = patch => chooseAerialField({ ...valid, ...patch });
function adjacent(value, up) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  view.setBigUint64(0, view.getBigUint64(0) + (up ? 1n : -1n));
  return view.getFloat64(0);
}

test('current view shell boundaries include zero and exclude top, space and below datum', () => {
  assert.equal(choose({}), true);
  for (const cameraHeight of [0, -0, Number.MIN_VALUE, 99999, adjacent(100000, false), Math.fround(100000 - 1 / 128)]) {
    assert.equal(choose({ cameraHeight }), true, String(cameraHeight));
  }
  for (const cameraHeight of [-Number.MIN_VALUE, -1, 100000, adjacent(100000, true), Math.fround(100000 + 1 / 128), 5998000, Number.MAX_VALUE]) {
    assert.equal(choose({ cameraHeight }), false, String(cameraHeight));
  }
});

test('scaled atmospheres use the canonical 0.1 metre minimum with strict top exclusion', () => {
  for (const atmosphereThickness of [1e-5, 0.25, 2]) {
    const top = Math.max(100000 * atmosphereThickness, 0.1);
    assert.equal(choose({ atmosphereThickness, cameraHeight: adjacent(top, false) }), true);
    assert.equal(choose({ atmosphereThickness, cameraHeight: top }), false);
    assert.equal(choose({ atmosphereThickness, cameraHeight: adjacent(top, true) }), false);
  }
  // Nonpositive finite scales retain the canonical shell floor; they are not
  // interpreted as an independent atmosphere OFF control.
  for (const atmosphereThickness of [-1, -0, 0, 1e-12, 1e-6]) {
    assert.equal(choose({ atmosphereThickness, cameraHeight: 0 }), true);
    assert.equal(choose({ atmosphereThickness, cameraHeight: adjacent(0.1, false) }), true);
    assert.equal(choose({ atmosphereThickness, cameraHeight: 0.1 }), false);
  }
});

test('every required flag and strict world radius gate independently reject', () => {
  for (const patch of [{ enabled: false }, { prepared: false }, { atmosphereEnabled: false },
    { cloudsEnabled: true }, { waterEnabled: true }]) assert.equal(choose(patch), false);
  for (const worldRadius of [-100, -0, 0, 0.5, adjacent(0.5, false)]) assert.equal(choose({ worldRadius }), false);
  for (const worldRadius of [adjacent(0.5, true), 1, 1737400, Number.MAX_VALUE]) assert.equal(choose({ worldRadius }), true);
});

test('strict boolean and finite numeric validation runs before all disabled early returns', () => {
  for (const key of ['enabled', 'prepared', 'atmosphereEnabled', 'cloudsEnabled', 'waterEnabled']) {
    for (const value of [undefined, null, 0, 1, '', 'true', {}, [], new Boolean(true)]) {
      assert.throws(() => chooseAerialField({ ...valid, enabled: false, [key]: value }), TypeError, `${key}:${String(value)}`);
    }
  }
  for (const key of ['cameraHeight', 'atmosphereThickness', 'worldRadius', 'bodyCoverage']) {
    for (const value of [undefined, null, NaN, Infinity, -Infinity, '1', true, {}, new Number(1)]) {
      assert.throws(() => chooseAerialField({ ...valid, enabled: false, [key]: value }), TypeError, `${key}:${String(value)}`);
    }
  }
  for (const atmosphereThickness of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
    assert.throws(() => choose({ enabled: false, atmosphereThickness }), /overflow/);
  }
  for (const input of [undefined, null, {}, []]) assert.throws(() => chooseAerialField(input), TypeError);
});

test('experimental quarter coverage admits mixed horizons but rejects sky-only views',()=>{
  for(const bodyCoverage of [0,1/64,15/64,adjacent(.25,false)])assert.equal(choose({bodyCoverage}),false);
  for(const bodyCoverage of [.25,adjacent(.25,true),24/64,.5,.75,1])assert.equal(choose({bodyCoverage}),true);
  for(const bodyCoverage of [.25,.5,1]) {
    for(const patch of [{enabled:false},{prepared:false},{cloudsEnabled:true},{waterEnabled:true},
      {atmosphereEnabled:false},{cameraHeight:100000},{cameraHeight:-1}]) {
      assert.equal(choose({bodyCoverage,...patch}),false);
    }
  }
  for(const bodyCoverage of [-.01,1.01])assert.throws(()=>choose({bodyCoverage}),/0\.\.1/);
});

test('policy is deterministic, input-preserving and independent of host, scene and history', () => {
  const before = { ...valid };
  for (let i = 0; i < 20; i++) assert.equal(chooseAerialField(valid), true);
  assert.deepEqual(valid, before);
  const source = readFileSync(new URL('../engine/render/aerial-field-policy.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bimport\s|\brequire\(|\bwindow\b|\bprocess\b|\bperformance\b|\bDate\b/);
});
