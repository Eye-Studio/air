import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as pause } from 'node:timers/promises';
import { createReliefViewRayQuery } from '../../engine/terrain/relief-view-query.mjs';
import { createPlanetCameraRelief } from '../../engine/terrain/planet-relief-stream.mjs';
import { readPointReliefResponse } from '../../engine/terrain/point-relief-loader.mjs';

const xyz = ([x,y,z]) => ({x,y,z});

/** Run actual camera residency over authored Rocket inputs. The transaction
 * port captures CPU publication only; the caller must upload to a real RHI.
 */
export async function withRocketCameraRelief(fixture, origin) {
  const base = new URL(origin);
  assert.ok(base.protocol === 'https:' && !base.username && !base.password
    && base.pathname === '/' && !base.search && !base.hash, 'Exact HTTPS origin');
  const {scene,metadata} = fixture, radius = scene.body.radius;
  assert.equal(scene.relief[0], 3, 'Actor single-point fixture required');
  const query = createReliefViewRayQuery({radius, relief:scene.payload.relief, packet:scene.relief});
  const interest = scene.world.surfaceViewInterest(xyz(metadata.cameraWorld), xyz(metadata.basis.forward), scene.body, query);
  const metresPerPixel = Math.max(interest.distance,.01) * Math.tan(metadata.fov*Math.PI/360) / metadata.height;
  const requests = [], controller = new AbortController();
  const fetchPort = async (path, options = {}) => {
    assert.ok(typeof path === 'string' && /^\/(?:assets\/world\/terrain\/global\/|world-data\/terrain-detail\/copernicus-point-v1\/)/.test(path), 'Bounded terrain service path');
    assert.ok(requests.length < 32, 'Camera fixture request count');
    const response = await fetch(new URL(path,base), {...options,
      signal:AbortSignal.any([controller.signal,options.signal,AbortSignal.timeout(15000)].filter(Boolean)), redirect:'error'});
    const bytes = await readPointReliefResponse(response,16*1024*1024);
    requests.push({path,status:response.status,bytes:bytes.length,
      sha256:createHash('sha256').update(bytes).digest('hex')});
    const headers = new Headers(response.headers);
    headers.delete('content-encoding'); headers.set('content-length',String(bytes.length));
    return new Response(bytes,{status:response.status,headers});
  };
  const residency = createPlanetCameraRelief({initial:scene.payload,radius,pointDetail:true,
    protectPrimary:true,fetch:fetchPort,crypto:globalThis.crypto});
  try {
    const demand = {primary:scene.payload,...interest,metresPerPixel};
    const initialState = residency.request(demand), deadline = performance.now()+30000;
    let published = false;
    while (performance.now() < deadline) {
      if (residency.stats().error) throw Error(residency.stats().error);
      if (residency.publish(() => ({commit(){published=true;},dispose(){}}))) break;
      if (initialState === 'resident') break;
      await pause(10);
    }
    assert.ok(published, 'Authored camera must publish a distinct relief generation');
    const surface = residency.viewSurface(), status = residency.stats();
    assert.equal(surface.packet[0], 4, 'Actual camera interest must compose a point pair');
    const relief = surface.relief.gpuPacket(radius, {bodyCenter:scene.metadata.bodyCenter,renderOrigin:scene.metadata.origin});
    const cameraResidency = {interest,metresPerPixel,initialState,status,requests,
      actorKey:scene.payload.relief.pointRegion.key,
      scope:'Actual CPU camera demand/load/composition; capture transaction is not a GPU upload or browser-state observation.'};
    return {...fixture,scene:{...scene,relief,payload:{...scene.payload,...surface,packet:relief},
      metadata:{...scene.metadata,reliefVersion:4}},
      metadata:{...metadata,cameraResidency,realdata:{...metadata.realdata,reliefVersion:4}}};
  } finally { controller.abort(); residency.dispose(); await residency.whenIdle(); }
}
