import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const a=app.indexOf('      const forestRasterLighting ='),b=app.indexOf('      const sunUp =',a);
assert.ok(a>0&&b>a);const block=app.slice(a,b);
for(const [ready,inRay,counts]of [[true,false,[0,0,1]],[false,false,[1,1,1]],[true,true,[1,1,1]]])
test(`ready raster lighting avoids redundant collision rays: ready=${ready}, ray=${inRay}`,()=>{
 const calls=[0,0,0],env={characterInRayScene:inRay,rhi:{hasForestCharacterLighting:()=>ready},enableSun:true,
  lightingAnchor:{},playerUp:{},sunDir:{},renderOrigin:{},lightingAnchorWorld:{},
  sampleCharacterSunShadow(){calls[0]++;return .25;},sunVisibilityFromSceneJS(){calls[1]++;return .5;},sunVisibilityFromCameraJS(){calls[2]++;return .75;}};
 const result=new Function(...Object.keys(env),block+'return {sunShadow,sunVisibleAtCharacter};')(...Object.values(env));
 assert.deepEqual(calls,counts);assert.equal(result.sunShadow,ready&&!inRay?1:.25);
 assert.equal(result.sunVisibleAtCharacter,ready&&!inRay?.75:.375);
});
