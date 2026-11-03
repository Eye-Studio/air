import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createGeographicView } from '../env/browser/geographic-view.mjs';
const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
const world = context.window.EngineWorld;
vm.runInNewContext(readFileSync(new URL('../engine/camera.js', import.meta.url), 'utf8'), context);
const body = { radius: 6371000, center: { x: 1e12, y: -1e12, z: 1e12 } };
const dot = (a,b) => a.x*b.x+a.y*b.y+a.z*b.z;

test('geographic optical basis matches the camera convention and survives its first turn without mirroring', () => {
  const tools = context.window.EngineCamera.createCameraTools({ math: world, world: {
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }), gravityBody: body,
  } });
  for (const [lat, lon] of [[22.96, .05], [0, 180], [-32.6, -70], [90, 0], [-90, 170]]) {
    for (const pitch of [-90, -55, 0, 60, 90]) {
      const view = createGeographicView(`?geoLat=${lat}&geoLon=${lon}&geoHeight=400&geoPitch=${pitch}`, world, body);
      assert.ok(dot(world.cross3(view.forward, view.right), view.up) > .999999,
        'EngineCamera uses forward cross right = up');
      for (const angles of [[1e-5, 0, 0], [0, 1e-5, 0], [0, 0, 1e-5]]) {
        const state = { forward: { ...view.forward }, right: { ...view.right }, up: { ...view.up } };
        tools.rotateFreeCamera(state, ...angles);
        for (const axis of ['forward', 'right', 'up']) {
          assert.ok(dot(state[axis], view[axis]) > .999999, `${axis} flipped on the first turn`);
        }
      }
    }
  }
});

test('geographic free views retain f64 body position, north-up axes and pole/dateline coverage', () => {
  for (const [lat,lon] of [[23,0],[46.5,9.5],[-32.6,-70],[90,0],[-90,170],[0,180]]) {
    const view=createGeographicView(`?geoLat=${lat}&geoLon=${lon}&geoHeight=10000`,world,body);
    const coordinates=world.worldToGeodetic(view.eye,body);
    assert.ok(Math.abs(coordinates.lat-lat)<1e-8);assert.ok(Math.abs(coordinates.height-10000)<.001);
    for(const axis of [view.up,view.right,view.forward])assert.ok(Math.abs(dot(axis,axis)-1)<1e-12);
    assert.ok(Math.abs(dot(view.right,view.up))<1e-12);
    assert.ok(Math.abs(dot(view.up,view.forward))<1e-12);
    assert.ok(dot(view.forward,world.geographicFrame({lat,lon,height:0},body).up)<-.999999);
    assert.ok(Object.isFrozen(view.eye));
  }
});
test('absent geographic view does no placement and malformed explicit views fail closed', () => {
  assert.equal(createGeographicView('?scene=earth',world,body),null);
  for(const query of ['?geoLat=23','?geoLat=90.1&geoLon=0&geoHeight=100','?geoLat=0&geoLon=0&geoHeight=',
    '?geoLat=NaN&geoLon=0&geoHeight=10','?geoLat=0&geoLon=Infinity&geoHeight=10','?geoLat=0&geoLon=0&geoHeight=0']) {
    assert.throws(()=>createGeographicView(query,world,body),/Geographic view/);
  }
});
test('daylight is explicit QA authoring, not an implicit camera side effect', () => {
  const query='?geoLat=23&geoLon=0&geoHeight=10000';
  assert.equal(createGeographicView(query,world,body).sunDirection,null);
  const light=createGeographicView(`${query}&geoSun=1`,world,body).sunDirection;
  assert.ok(Math.abs(dot(light,light)-1)<1e-12);
  assert.ok(Math.abs(light.y-Math.sin(23*Math.PI/180))<1e-12);
});

test('authored pitch rotates about local east without moving the camera or forcing sunlight',()=>{
  const query='?geoLat=23&geoLon=0.062&geoHeight=1000';
  const initial=createGeographicView(query,world,body),radial=world.geographicFrame({lat:23,lon:.062,height:1000},body).up;
  assert.deepEqual(createGeographicView(query+'&geoPitch=-90',world,body),initial);
  for(const pitch of [-90,-30,0,60,90]){
    const view=createGeographicView(query+'&geoPitch='+pitch,world,body);
    assert.deepEqual(view.eye,initial.eye);assert.equal(view.sunDirection,null);
    for(const axis of [view.forward,view.up,view.right])assert.ok(Math.abs(dot(axis,axis)-1)<1e-12);
    assert.ok(Math.abs(dot(view.forward,view.up))<1e-12);
    assert.ok(Math.abs(dot(view.forward,radial)-Math.sin(pitch*Math.PI/180))<1e-12);
  }
  for(const suffix of ['','NaN','91','-91','0&geoPitch=1'])assert.throws(()=>createGeographicView(query+'&geoPitch='+suffix,world,body),/pitch/);
  assert.throws(()=>createGeographicView('?geoPitch=0',world,body),/requires/);
});
