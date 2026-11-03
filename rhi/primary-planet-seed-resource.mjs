import { createPlanetMeshSeedPass, packPlanetSeedFrame } from './planet-mesh-seed-pass.mjs';
import { isRestoredPrimaryPlanetCover } from '../engine/terrain/primary-planet-cover-packet.mjs';

export const PRIMARY_PLANET_SEED_LAYOUT = Object.freeze({ entries: Object.freeze([
  Object.freeze({ binding: 0, visibility: 4, texture: Object.freeze({ sampleType: 'unfilterable-float', viewDimension: '2d' }) }),
]) });
const axes = ['x', 'y', 'z'];
const jitter = [{x:0,y:0},{x:-.25,y:-.25},{x:.25,y:-.25},{x:-.25,y:.25},{x:.25,y:.25}];

/** Primary-only resource owner. Install/source changes require an idle encoder.
 * Caller finishes or discards its encoder before finishFrame. Queue fences own
 * retirement; no resource or borrowed command encoder is destroyed early. */
export async function createPrimaryPlanetSeedResource(device, { layout, createPass = createPlanetMeshSeedPass } = {}) {
  if (!layout) throw TypeError('Primary planet seed layout');
  const pass = await createPass(device, { bodySplit: true, allowMirrored: true, maxMeshes: 1024, maxDraws: 1536 });
  let closed = false, disposing = null, encoding = null, sourceToken = null;
  let active = null, targets = null, installing = false, frameSize = null, rectangles = [], revision = 0, enabled = true;
  const retirements = new Set();
  const alive = () => { if (closed) throw Error('Primary planet seed resource closed'); };
  const idle = () => { alive(); if (encoding) throw Error('Primary planet seed mutation requires idle encoder'); };
  const retire = destroy => {
    const pending = device.queue.onSubmittedWorkDone().catch(() => {}).then(destroy);
    retirements.add(pending); pending.then(() => retirements.delete(pending), () => retirements.delete(pending)); return pending;
  };
  const release = value => { for (const handle of value.handles) pass.releaseMesh(handle); };
  const clear = (encoder, value) => {
    const p = encoder.beginRenderPass({ label: 'primary-planet-seed-unknown',
      colorAttachments: [{ view: value.hitView, loadOp: 'clear', storeOp: 'store', clearValue: {r:0,g:0,b:0,a:-1} }],
      depthStencilAttachment: { view: value.depthView, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 } });
    p.end();
  };
  function ensureTargets(width, height) {
    if (![width,height].every(n => Number.isSafeInteger(n) && n > 0 && n <= (device.limits?.maxTextureDimension2D ?? 8192)))
      throw RangeError('Primary planet seed target dimensions');
    if (targets?.width === width && targets.height === height) return targets;
    let hit, depth;
    try {
      hit = device.createTexture({label:'primary-planet-seed',size:[width,height],format:'rgba32float',usage:16|4});
      depth = device.createTexture({label:'primary-planet-seed-depth',size:[width,height],format:'depth32float',usage:16});
      const hitView = hit.createView(), depthView = depth.createView();
      const bindGroup = device.createBindGroup({layout,entries:[{binding:0,resource:hitView}]});
      const next = {width,height,hitView,depthView,bindGroup,destroy(){hit.destroy();depth.destroy();}};
      if (targets) { const previous = targets; void retire(() => previous.destroy()); }
      targets = next; return next;
    } catch(error) { hit?.destroy(); depth?.destroy(); throw error; }
  }
  return Object.freeze({
    setEnabled(value) {
      idle(); if (typeof value !== 'boolean') throw TypeError('Primary planet enabled flag');
      if (enabled === value) return false;
      enabled = value; return true;
    },
    setSource(token) {
      idle(); if (!token || typeof token !== 'object') throw TypeError('Primary planet source token');
      if (sourceToken === token) return false;
      sourceToken = token;
      if (active) { const previous = active; active = null; void retire(() => release(previous)); }
      return true;
    },
    async install(cover, { token } = {}) {
      idle();
      if (!isRestoredPrimaryPlanetCover(cover)) throw TypeError('Restored primary planet cover required');
      if (!token || token !== sourceToken) throw Error('Stale primary planet source');
      if (installing) throw Error('Primary planet installation already pending');
      installing = true;
      const handles = [];
      try {
        await Promise.all([...retirements]); idle();
        if (token !== sourceToken) throw Error('Stale primary planet source');
        for (const mesh of cover.meshes) handles.push(pass.upload(mesh));
        if (revision >= Number.MAX_SAFE_INTEGER) throw Error('Primary planet revision exhausted');
        const previous = active;
        active = {cover,handles,token,revision:++revision};
        if (previous) void retire(() => release(previous));
        return true;
      } catch(error) { for (const handle of handles) pass.releaseMesh(handle); throw error; }
      finally { installing = false; }
    },
    beginFrame(encoder) {
      idle(); if (!encoder) throw TypeError('Primary planet encoder');
      encoding = encoder; frameSize = null; rectangles = []; pass.beginFrame();
    },
    encodeView({encoder,camera,bodyCenter,viewport,targetWidth,targetHeight,radius,token,coverageSampleIndex=0}={}) {
      alive(); if (encoder !== encoding || !encoding) throw Error('Primary planet frame encoder mismatch');
      if (!Number.isInteger(coverageSampleIndex) || coverageSampleIndex < 0 || coverageSampleIndex > 4)
        throw RangeError('Primary planet coverage sample');
      // Validate the actual camera/basis even when the cover is absent.
      const sampleOffset = jitter[coverageSampleIndex];
      packPlanetSeedFrame({anchor:{x:0,y:0,z:0},camera,viewport,bodyCenter,bodySplit:true,allowMirrored:true,sampleOffset});
      if (viewport.x + viewport.width > targetWidth || viewport.y + viewport.height > targetHeight)
        throw RangeError('Primary planet viewport outside target');
      if (frameSize && (frameSize.width !== targetWidth || frameSize.height !== targetHeight))
        throw Error('Primary planet target resize requires a new frame');
      const target = ensureTargets(targetWidth,targetHeight);
      frameSize = {width:targetWidth,height:targetHeight};
      // Disjoint eyes share the attachment without erasing each other. An
      // overlapping redraw starts UNKNOWN again before its immediate Trace.
      if (!rectangles.length || rectangles.some(r => viewport.x < r.x+r.width && r.x < viewport.x+viewport.width
          && viewport.y < r.y+r.height && r.y < viewport.y+viewport.height)) {
        clear(encoder,target); rectangles = [];
      }
      rectangles.push({...viewport});
      const physicalFov = 360/Math.PI * Math.atan(.5*Math.tan(camera.fov*Math.PI/360));
      // Exact view match is intentionally conservative until moving-view reuse
      // has its own bound. The planner's cone encloses every camera roll.
      const admitted = enabled && active && token === sourceToken && token === active.token && radius === active.cover.radius
        && active.cover.views.some(v => v.width === viewport.width && v.height === viewport.height
          && Math.abs(v.verticalFovDegrees-physicalFov) <= 1e-12
          && axes.every(k => v.position[k] === camera.position[k]-bodyCenter[k] && v.forward[k] === camera.forward[k]));
      if (admitted) pass.encodeBatch(encoder,active.handles,{
        camera,viewport,bodyCenter,sampleOffset,hitView:target.hitView,depthView:target.depthView,clear:false });
      return Object.freeze({bindGroup:target.bindGroup,admitted:!!admitted,generation:admitted?active.cover.generation:null,revision:admitted?active.revision:0});
    },
    finishFrame(encoder) {
      alive(); if (!encoding || encoding !== encoder) throw Error('Primary planet finish encoder mismatch');
      encoding = null;
    },
    status() { return Object.freeze({generation:active?.cover.generation??null,meshes:active?.handles.length??0,installing,encoding:!!encoding,enabled}); },
    dispose() {
      if (disposing) return disposing;
      idle(); closed = true;
      disposing = Promise.all([...retirements]).then(() => device.queue.onSubmittedWorkDone().catch(() => {})).then(() => {
        pass.dispose(); active = null; targets?.destroy(); targets = null;
      });
      return disposing;
    },
  });
}
