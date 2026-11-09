import test from 'node:test';
import assert from 'node:assert/strict';
import {admitSkyRadianceField} from '../engine/render/sky-field-admission.mjs';
import {describeSkyRadianceField} from '../engine/render/sky-radiance-field-state.mjs';

const sun = degrees => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180), 0];
function fixture() {
  return {
    descriptor:{enabled:true, indirectEnabled:true, atmosphereEnabled:true, sunEnabled:true,
      bodyId:'authored-body', modelRevision:'tracked-model', bodyCenter:[0, 0, 0],
      radius:1000, anchor:[0, 1010, 0], east:[1, 0, 0], up:[0, 1, 0], north:[0, 0, 1],
      sunDirection:sun(45), sunIntensity:36, atmosphereDensity:1, atmosphereThickness:1, resolution:[64, 32]},
    capabilities:{worldGeometry:true, globalRelief:false, cloudTransport:false},
    qualification:{modelRevision:'tracked-model', bodyId:'authored-body', radius:1000,
      atmosphereDensity:1, atmosphereThickness:1, resolution:[64, 32], anchorAltitudeRange:[9, 11],
      radiusMeters:32, upOffsetRange:[-8.01, 8.01], sunElevationRange:[2, 89]},
  };
}
function rejected(input, reason) {
  const result = admitSkyRadianceField(input);
  assert.deepEqual(Object.keys(result), ['admitted', 'reason']);
  assert.equal(result.admitted, false);
  assert.equal(typeof result.reason, 'string');
  if (reason) assert.equal(result.reason, reason);
  assert.ok(Object.isFrozen(result));
  return result;
}

test('sampled admission returns immutable qualification-derived domain and exact source identities', () => {
  const input = fixture(), before = structuredClone(input);
  const result = admitSkyRadianceField(input);
  assert.equal(result.admitted, true);
  assert.equal(result.descriptorKey, describeSkyRadianceField(input.descriptor).key);
  assert.deepEqual(JSON.parse(result.qualificationKey), input.qualification);
  assert.equal(result.bodyId, input.descriptor.bodyId);
  assert.equal(result.modelRevision, input.descriptor.modelRevision);
  assert.equal(result.radiusMeters, 32);
  assert.equal(result.minUpOffset, -8.01);
  assert.equal(result.maxUpOffset, 8.01);
  assert.equal(result.minSunUp, Math.sin(2 * Math.PI / 180));
  assert.equal(result.maxSunUp, Math.sin(89 * Math.PI / 180));
  assert.ok(Object.isFrozen(result));
  assert.throws(() => { result.radiusMeters = 100; }, TypeError);
  assert.deepEqual(input, before);
  input.qualification.upOffsetRange[0] = -100;
  input.descriptor.anchor[1] = 99999;
  assert.equal(result.minUpOffset, -8.01);
  assert.deepEqual(JSON.parse(result.qualificationKey), before.qualification);
  rejected(input);
  assert.equal(result.admitted, true, 'a later rejection cannot mutate a previous result');
});

test('altitude and solar endpoints are inclusive with no tolerance expansion', () => {
  for (const altitude of [9, 11]) for (const elevation of [2, 89]) {
    const input = fixture();
    input.descriptor.anchor[1] = 1000 + altitude;
    input.descriptor.sunDirection = sun(elevation);
    assert.equal(admitSkyRadianceField(input).admitted, true);
  }
  for (const altitude of [9 - 1e-9, 11 + 1e-9]) {
    const input = fixture(); input.descriptor.anchor[1] = 1000 + altitude;
    rejected(input, 'outside-altitude');
  }
  for (const elevation of [2 - 1e-9, 89 + 1e-9, 0, -6, 90]) {
    const input = fixture(); input.descriptor.sunDirection = sun(elevation);
    rejected(input, 'outside-solar-domain');
  }
});

test('narrower qualification is retained exactly including zero-radius singleton domains', () => {
  const input = fixture();
  Object.assign(input.qualification, {radiusMeters:0, upOffsetRange:[0, 0],
    sunElevationRange:[45, 45], anchorAltitudeRange:[10, 10]});
  const result = admitSkyRadianceField(input);
  assert.equal(result.admitted, true);
  assert.equal(result.radiusMeters, 0);
  assert.equal(result.minUpOffset, 0);
  assert.equal(result.maxUpOffset, 0);
  assert.equal(result.minSunUp, Math.sin(Math.PI / 4));
  input.descriptor.sunDirection = sun(44.999);
  rejected(input, 'outside-solar-domain');
});

test('F64 subtraction and hypot preserve large-world sub-F32 altitude differences', () => {
  const input = fixture();
  const center = [1e12, -1e12, 2e12], radius = 6371000, altitude = 10.125;
  Object.assign(input.descriptor, {bodyCenter:center, radius,
    anchor:[center[0], center[1] + radius + altitude, center[2]]});
  Object.assign(input.qualification, {radius, anchorAltitudeRange:[altitude, altitude]});
  assert.equal(admitSkyRadianceField(input).admitted, true);
  input.descriptor.anchor[1] += .125;
  rejected(input, 'outside-altitude');
  input.descriptor.anchor = [center[0] + 3, center[1] + 4, center[2]];
  input.descriptor.radius = input.qualification.radius = 4;
  input.qualification.anchorAltitudeRange = [1, 1];
  assert.equal(admitSkyRadianceField(input).admitted, true, 'altitude uses hypot, not only the up axis');
});

test('solar elevation uses descriptor up, not a global axis', () => {
  const input = fixture();
  Object.assign(input.descriptor, {up:[1, 0, 0], east:[0, 1, 0], north:[0, 0, 1], sunDirection:[1, 0, 0]});
  rejected(input, 'outside-solar-domain');
  input.descriptor.sunDirection = [Math.sin(2 * Math.PI / 180), Math.cos(2 * Math.PI / 180), 0];
  assert.equal(admitSkyRadianceField(input).admitted, true);
});

test('all disable flags and zero energy reject without stale source/domain keys', () => {
  for (const key of ['enabled', 'indirectEnabled', 'atmosphereEnabled', 'sunEnabled']) {
    const input = fixture(); input.descriptor[key] = false;
    rejected(input, 'disabled');
  }
  for (const key of ['sunIntensity', 'atmosphereDensity']) {
    const input = fixture(); input.descriptor[key] = 0;
    rejected(input, 'disabled');
  }
});

test('only explicit supported capabilities admit', () => {
  for (const key of ['worldGeometry', 'globalRelief', 'cloudTransport']) {
    const input = fixture(); input.capabilities[key] = !input.capabilities[key];
    rejected(input, 'unsupported-capabilities');
    for (const value of [undefined, null, 0, 1, 'false']) {
      input.capabilities[key] = value;
      rejected(input, 'invalid-capabilities');
    }
  }
});

test('every model/profile identity must match exactly, not approximately', () => {
  for (const [key, value] of Object.entries({bodyId:'other', modelRevision:'other', radius:1000.000001,
    atmosphereDensity:1.000001, atmosphereThickness:1.000001, resolution:[128, 32]})) {
    const input = fixture(); input.descriptor[key] = value;
    rejected(input, 'qualification-mismatch');
  }
  const a = fixture(), b = fixture(); b.descriptor.sunIntensity = 12;
  assert.equal(admitSkyRadianceField(b).admitted, true);
  assert.notEqual(admitSkyRadianceField(a).descriptorKey, admitSkyRadianceField(b).descriptorKey);
});

test('qualification cannot widen reviewed radius, vertical, solar or resolution limits', () => {
  const cases = {radiusMeters:[-1, 32.000001, Infinity, NaN, '32'],
    upOffsetRange:[[-8.010001, 8], [-8, 8.010001], [1, -1]],
    sunElevationRange:[[1.99999, 89], [2, 89.00001], [90, 2]],
    anchorAltitudeRange:[[11, 9], [0, Infinity], [NaN, 11]],
    resolution:[[32, 64], [128, 32], [64, 31.99999]],
    radius:[0, -1, Infinity], atmosphereDensity:[0, -1, NaN], atmosphereThickness:[0, -1, Infinity],
    bodyId:['', null, 12], modelRevision:['', null, 12]};
  for (const [key, values] of Object.entries(cases)) for (const value of values) {
    const input = fixture(); input.qualification[key] = value;
    rejected(input, 'invalid-qualification');
  }
});

test('strict deep schema rejects missing, inherited, symbol, hidden and accessor fields', () => {
  for (const section of ['descriptor', 'capabilities', 'qualification']) {
    for (const key of Object.keys(fixture()[section])) {
      const input = fixture(); delete input[section][key]; rejected(input);
    }
    for (const extra of ['unknown', Symbol('unknown')]) {
      const input = fixture(); input[section][extra] = true; rejected(input);
    }
    for (const replacement of [null, [], new Date(), Object.create(fixture()[section])]) {
      const input = fixture(); input[section] = replacement; rejected(input);
    }
    const hidden = fixture();
    Object.defineProperty(hidden[section], 'hidden', {value:1}); rejected(hidden);
    const getter = fixture(), key = Object.keys(getter[section])[0];
    Object.defineProperty(getter[section], key, {get() { throw Error('getter executed'); }, enumerable:true});
    rejected(getter);
  }
  for (const input of [undefined, null, {}, [], {...fixture(), extra:true}, Object.create(fixture())]) rejected(input);
  const input = fixture(); input[Symbol('extra')] = 1; rejected(input, 'invalid-request');
});

test('arrays reject holes, accessors, extras, typed arrays and nonfinite entries', () => {
  for (const section of ['descriptor', 'qualification']) {
    for (const key of Object.keys(fixture()[section]).filter(key => Array.isArray(fixture()[section][key]))) {
      for (const mutate of [
        array => { delete array[0]; return array; },
        array => { array[0] = NaN; return array; },
        array => { array[0] = Infinity; return array; },
        array => { array[0] = '0'; return array; },
        array => { array.extra = 1; return array; },
        array => { array[Symbol('extra')] = 1; return array; },
        array => { Object.defineProperty(array, '0', {get() { throw Error('getter executed'); }}); return array; },
        array => new Float64Array(array),
      ]) {
        const input = fixture(); input[section][key] = mutate(input[section][key]); rejected(input);
      }
    }
  }
});

test('descriptor validation remains strict even when disabled', () => {
  for (const [key, value] of Object.entries({radius:Infinity, sunIntensity:-1, atmosphereDensity:NaN,
    atmosphereThickness:0, up:[0, 2, 0], east:[0, 1, 0], sunDirection:[0, 0, 0], resolution:[64, 1]})) {
    const input = fixture(); input.descriptor[key] = value;
    rejected(input, 'invalid-descriptor');
    input.descriptor.enabled = false;
    rejected(input, 'invalid-descriptor');
  }
  const input = fixture(); input.descriptor.bodyCenter = [-Number.MAX_VALUE, 0, 0];
  input.descriptor.anchor = [Number.MAX_VALUE, 0, 0];
  rejected(input, 'outside-altitude');
});
