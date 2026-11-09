import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {estimateAtmosphereSkyBoundary as sky,skyBoundaryLuminance} from '../engine/render/atmosphere-sky-boundary.mjs';
const defaults={sunDirection:[0,1,0],up:[0,1,0],sunIntensity:36,enableSun:true,enableAtmosphere:true,density:1,height:0};
test('clear-air boundary is sourced by actual Sun/air, with no night or vacuum floor',()=>{
 for(const change of [{enableSun:false},{enableAtmosphere:false},{sunIntensity:0},{density:0},{sunDirection:[0,-1,0]}])assert.deepEqual(sky({...defaults,...change}),[0,0,0]);
 const noon=sky(defaults);assert.ok(noon[2]>noon[1]&&noon[1]>noon[0]&&noon[0]>0);
 assert.ok(skyBoundaryLuminance(sky({...defaults,height:200000}))<1e-10);
 assert.ok(Object.isFrozen(noon));
});
test('boundary follows intensity, air density and twilight smoothly and validates finite units',()=>{
 const full=sky(defaults),half=sky({...defaults,sunIntensity:18});full.forEach((v,i)=>assert.equal(v*.5,half[i]));
 assert.ok(skyBoundaryLuminance(sky({...defaults,density:.1}))<skyBoundaryLuminance(full));
 const a=sky({...defaults,sunDirection:[1,-.0999,0]}),b=sky({...defaults,sunDirection:[1,-.1,0]});
 assert.ok(Math.abs(skyBoundaryLuminance(a)-skyBoundaryLuminance(b))<.0001);
 for(const change of [{sunDirection:[0,0,0]},{density:-1},{height:NaN},{sunIntensity:Infinity}])assert.throws(()=>sky({...defaults,...change}));
});
test('raster suit has no unconditional material self-emission and host world ambient has no authored floor',()=>{
 const shader=readFileSync(new URL('../shaders/webgpu/character.js',import.meta.url),'utf8');
 assert.match(shader,/let diffuse = albedo \* \(sunCol \* 0.85 \+ skyAmb \* 1.15\);/);
 assert.doesNotMatch(shader,/\+ albedo \* 0\.015/);
 const host=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 assert.match(host,/ambient: worldAmbient/);assert.doesNotMatch(host,/const (?:earthAmbient|orbitAmbient) =/);
});
