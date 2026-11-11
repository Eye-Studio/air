import assert from 'node:assert/strict';
import {ROCKET_SITE} from '../../engine/game/rocket-mission-spec.mjs';

const vec=p=>[p.x,p.y,p.z];
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const unit=a=>{const n=Math.hypot(...a);assert.ok(Number.isFinite(n)&&n>1e-8);return a.map(v=>v/n);};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

/** Explicit QA camera, measured above the resident terrain, not sea level. */
export function withRocketNearGroundCamera(fixture,{clearance=1.7}={}){
  assert.ok(Number.isFinite(clearance)&&clearance>=.1&&clearance<=3,'Bounded ground clearance');
  assert.ok(!fixture.metadata.cameraResidency,'Move camera before requesting its residency');
  const {scene,metadata:m}=fixture;
  const [east,,north]=ROCKET_SITE.camera;
  const surfaceWorld=vec(scene.localSurfacePoint(east,0,north));
  const cameraWorld=vec(scene.localSurfacePoint(east,clearance,north));
  const surfaceUp=unit(sub(cameraWorld,surfaceWorld));
  assert.ok(Math.abs(Math.hypot(...sub(cameraWorld,surfaceWorld))-clearance)<1e-7,'Actual terrain clearance');
  const forward=unit(sub(m.targetWorld,cameraWorld));
  const right=unit(cross(surfaceUp,forward)),up=unit(cross(forward,right));
  const camera=sub(cameraWorld,scene.metadata.origin);
  const cameraHeight=Math.hypot(...sub(cameraWorld,scene.metadata.bodyCenter))-scene.body.radius;
  const frame=fixture.frame.slice();frame.set(camera,4);frame[59]=cameraHeight;
  frame[11]=Math.hypot(...sub(m.targetWorld,cameraWorld));
  frame.set(forward,72);frame.set(right,76);frame.set(up,80);
  assert.ok(frame.every(Number.isFinite));
  return {...fixture,frame,metadata:{...m,cameraWorld,camera,cameraHeight,basis:{forward,right,up},
    nearGroundCamera:{clearance,surfaceWorld,originalCameraWorld:m.cameraWorld,
      scope:'Authored near-ground QA camera; not captured browser state or ordinary FPS acceptance.'}}};
}
