import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createGeographicView } from '../env/browser/geographic-view.mjs';
const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), context);
const world = context.window.EngineWorld;
const body = { radius: 6371000, center: { x: 1e12, y: -1e12, z: 1e12 } };
const dot = (a,b) => a.x*b.x+a.y*b.y+a.z*b.z;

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
