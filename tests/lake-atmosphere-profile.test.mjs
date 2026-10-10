import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { createLakeQaAtmosphereProfile } from '../env/browser/lake-qa.mjs';

const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

for (const up of [{ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }]) {
  test(`atmosphere profiles use planet-local horizon with up=${JSON.stringify(up)}`, () => {
    const east = { x: 0, y: 0, z: 1 };
    const south = up.x ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const water = { baseLevel: 17, lakeRadius: 800,
      transform: { origin: { x: 6371000, y: -200, z: 300 }, east, south, up } };
    for (const [name, elevation] of [['day-horizon', 45], ['sunset-horizon', -1], ['night-horizon', -18]]) {
      const pose = createLakeQaAtmosphereProfile(water, name);
      close(dot(pose.sunDirection, pose.sunDirection), 1);
      close(dot(pose.sunDirection, up), Math.sin(elevation * Math.PI / 180));
      close(dot(sub(pose.aim, pose.eye), up), 0);
      close(dot(sub(pose.aim, pose.eye), south), water.lakeRadius);
      close(dot(sub(pose.eye, water.transform.origin), up), 19);
      assert.deepEqual(pose, createLakeQaAtmosphereProfile(water, name));
      assert.equal(pose.localSunElevationDegrees, elevation);
    }
  });
}

test('profile rejects unknown names and malformed authored frames', () => {
  assert.throws(() => createLakeQaAtmosphereProfile(null, 'night-horizon'), RangeError);
  assert.throws(() => createLakeQaAtmosphereProfile({}, 'other'), RangeError);
});

test('browser profiles are gated by local-only surface QA', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  assert.match(app, /atmosphereQAProfile = precisionQA && precisionQAView === 'lake-surface'/);
  assert.match(app, /\['day-horizon', 'sunset-horizon', 'night-horizon'\]\.includes\(requestedAtmosphereQA\)/);
  assert.match(app, /applyLakeAtmosphereQAProfile\(atmosphereQAProfile\)/);
});

test('actual profile controls switch on the same scene, reset intervals and expose pressed state', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const source = app.slice(app.indexOf('function lakeAtmosphereQAProfileLabelText'), app.indexOf('async function boot()'));
  assert.ok(source.startsWith('function lakeAtmosphereQAProfileLabelText'));
  const document = new JSDOM('<a id="precisionQaLabel"></a><div id="precisionQaMetrics">old sample</div>').window.document;
  const water = { baseLevel: 17, lakeRadius: 800, transform: {
    origin: { x: 6371000, y: -200, z: 300 }, up: { x: 1, y: 0, z: 0 },
    east: { x: 0, y: 0, z: 1 }, south: { x: 0, y: 1, z: 0 },
  } };
  const normalize3 = v => { const n = Math.hypot(v.x,v.y,v.z); return {x:v.x/n,y:v.y/n,z:v.z/n}; };
  const cross3 = (a,b) => ({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x});
  const context = { document, precisionQA: true, precisionQAView: 'lake-surface',
    atmosphereQAProfile: 'night-horizon', waterBodies:[water],
    window:{EngineLakeQA:{createLakeQaAtmosphereProfile}}, normalize3, cross3,
    syncFreeCameraAngles(){}, updateCameraModeToggle(){}, skyRotationFromDate:()=>0.7,
    simulationDate:new Date('2026-09-24T09:00:00Z'), precisionQAFrameTimes:[12,13],
    sunElevationSlider:{value:''}, sunAzimuthSlider:{value:''}, cameraMode:'ball',
    freeCamVel:{x:1,y:2,z:3},
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  const panel = context.setupLakeAtmosphereQAProfileSwitcher();
  assert.equal(context.setupLakeAtmosphereQAProfileSwitcher(),panel);
  const buttons = [...panel.querySelectorAll('button')];
  assert.equal(buttons[2].getAttribute('aria-pressed'),'true');
  for (const [index,profile] of [[0,'day-horizon'],[1,'sunset-horizon'],[2,'night-horizon']]) {
    context.precisionQAFrameTimes.push(9);
    buttons[index].click();
    assert.equal(context.atmosphereQAProfile,profile);
    assert.equal(context.cameraMode,'free');
    assert.equal(Math.hypot(...Object.values(context.freeCamVel)),0);
    assert.equal(context.precisionQAFrameTimes.length,0);
    assert.equal(document.getElementById('precisionQaMetrics').textContent,'Warming up frame-time sample...');
    assert.ok(document.getElementById('precisionQaLabel').textContent.includes(profile));
    assert.equal(buttons.filter(b=>b.getAttribute('aria-pressed')==='true').length,1);
    assert.equal(buttons[index].getAttribute('aria-pressed'),'true');
    const elevation = context.sunElevation*Math.PI/180;
    const azimuth = context.sunAzimuth*Math.PI/180-0.7;
    const reconstructed = {x:Math.cos(elevation)*Math.sin(azimuth),y:Math.sin(elevation),z:Math.cos(elevation)*Math.cos(azimuth)};
    const expected = createLakeQaAtmosphereProfile(water,profile).sunDirection;
    close(dot(reconstructed,expected),1);
  }
  context.precisionQA = false;
  assert.equal(context.setupLakeAtmosphereQAProfileSwitcher(),null);
  context.precisionQA = true; context.precisionQAView = 'lake-underwater';
  assert.equal(context.setupLakeAtmosphereQAProfileSwitcher(),null);
});
