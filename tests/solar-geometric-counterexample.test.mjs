import test from 'node:test';
import assert from 'node:assert/strict';
import {geographicShellBox} from '../engine/world/geographic-shell-box.mjs';
import {buildSolarBoxUpperGrid} from '../engine/world/solar-box-upper-grid.mjs';
import {boundRadialAltitude} from '../engine/world/radial-altitude-envelope.mjs';
test('physical spherical caster bounds cannot certify the camera-relative canonical altitude surface',()=>{
 const R=6371000,camera=[0,0,R+100];
 const box=geographicShellBox({latitude:[-.01,.01],longitude:[-.01,.01],height:[0,0],bodyRadius:R,bodyCenter:[0,0,0],renderOrigin:[0,0,0]});
 // Keep grid coordinates local while preserving the physical spherical box.
 const grid=buildSolarBoxUpperGrid({boxes:[box],sunDirection:[0,0,1],origin:[0,0,R],width:16,height:16,cellSize:200,minX:-1600,minY:-1600});
 assert.equal(grid.query(camera).status,'clear-for-supplied-boxes');
 const altitude=boundRadialAltitude({cameraPosition:camera,bodyCenter:[0,0,0],bodyRadius:R,cameraHeight:0,
  origin:camera,direction:[0,0,1],t0:0,t1:0});
 assert.equal(altitude.status,'bounded');assert.ok(altitude.altitude.min<=0&&altitude.altitude.max>=0);
 assert.equal(Math.hypot(...camera)-R,100);
 // The canonical flat field is zero here, despite being100m above the boxes.
 assert.equal(grid.sourceCoverageCertified,false);
});
