import { snapshotOpticalSceneSupport } from '../../engine/render/optical-scene-support.mjs';
import { planOpticalReactiveSupport } from '../../engine/render/optical-reactive-plan.mjs';

const xyz = v => [v.x, v.y, v.z];
const sameBox = (a, b) => a.min.every((v, i) => v === b.min[i]) && a.max.every((v, i) => v === b.max[i]);
const f32Key = values => JSON.stringify(values.map(Math.fround));

/** Explicit QA host controller, not a default/quality admission. The RHI owns
 * GPU lifetime; the character owns presented-pose commit/discard. */
export function createOpticalGameController() {
  let renderer, character, preparation, configuredKey, failedKey, failure, active = false, closed = false;
  let generation = 0, pending, previous, opticsEpoch = 0, transportEpoch = 0, lastOptics, lastTransport;
  let reason = 'unrequested', lastSummary = null;
  function disableCharacter() {
    if (active) character?.prepareOpticalGeometry({ enabled: false });
    active = false; pending = null; previous = null;
  }
  function beforeUpdate(options) {
    if (closed) return false;
    const { rhi, character: nextCharacter, sceneMode, visible, width, height, stereo, compare,
      frameGeneration, solverMode, dofMode, aperture, reflections, glossy, forced, clouds, water, rigid } = options;
    if (renderer !== rhi || character !== nextCharacter) {
      disableCharacter(); renderer = rhi; character = nextCharacter;
      configuredKey = undefined; failedKey = undefined; failure = undefined;
    }
    const eligible = rhi?.backend === 'webgpu' && character && visible === true && sceneMode === 'lab-room'
      && [1, 2, 3].includes(dofMode) && Number.isFinite(aperture) && aperture > .0001
      && stereo === false && compare === false && frameGeneration === false && solverMode === 0
      && forced === false && clouds === false && water === false && rigid === false
      && typeof reflections === 'boolean' && typeof glossy === 'boolean';
    if (!eligible) {
      disableCharacter(); reason = 'unsupported-or-disabled';
      if (configuredKey && !preparation) {
        const owner = renderer;
        preparation = owner.prepareOpticalView({ enabled: false }).catch(error => { failure = String(error.message ?? error); })
          .finally(() => { configuredKey = undefined; preparation = null; });
      }
      return false;
    }
    const spec = { width, height, capacity: [128, 128], features: { reflections, glossy }, maxBytes: 128 * 1024 ** 2 };
    const key = JSON.stringify(spec), status = rhi.getOpticalViewStatus();
    if (!preparation && failedKey !== key && (!status.ready || configuredKey !== key)) {
      disableCharacter(); const owner = renderer;
      preparation = Promise.resolve().then(() => {
        if (closed || renderer !== owner) return false;
        return owner.prepareOpticalView({ enabled: true, ...spec });
      })
        .then(ready => { if (!closed && renderer === owner && ready) configuredKey = key; })
        .catch(error => { if (renderer === owner) { failedKey = key; failure = String(error.message ?? error); } })
        .finally(() => { preparation = null; });
    }
    const ready = !preparation && configuredKey === key && status.ready;
    if (!ready) { disableCharacter(); reason = failure ? 'failed' : 'preparing'; return false; }
    character.prepareOpticalGeometry({ enabled: true }); active = true; reason = 'active'; return true;
  }
  function snapshotAfterUpdate() {
    if (!active || closed) return null;
    if (pending) throw Error('Optical game pose already pending');
    if (generation >= 0xfffffffe) throw RangeError('Optical game generation exhausted');
    pending = { pose: character.createOpticalGeometrySnapshot({ generation: ++generation }) };
    return pending.pose;
  }
  function canPresent() {
    if (!active || closed) return false;
    const status = renderer.getOpticalViewStatus();
    // The production RHI currently prepares the default three-slot owners.
    return status.ready && !status.character?.pending && (status.character?.inFlight ?? 0) < 3
      && !status.view?.graph?.encoded && (status.view?.graph?.inFlight ?? 0) < 3;
  }
  function buildPacket(packet, { transportKey } = {}) {
    if (!active || !pending || pending.metadata || closed) throw Error('Optical game requires one fresh pose');
    if (typeof transportKey !== 'string') throw TypeError('Authored optical transport identity required');
    const { baseFrame: frame, scene, views, skipSceneRender, rigidDraw } = packet.render;
    if (skipSceneRender || rigidDraw || views.length !== 1 || frame.characterInRayScene !== true)
      throw Error('Optical game packet ownership changed');
    const view = views[0], origin = xyz(view.renderOrigin), position = xyz(view.camPos);
    const camera = { position, forward: xyz(view.camForward), right: xyz(view.camRight), up: xyz(view.camUp),
      width: frame.renderWidth, height: frame.renderHeight, fov: frame.fov,
      apertureDiameter: frame.aperture, focusDistance: frame.focusDist, ySign: -1 };
    const opticsKey = f32Key([frame.renderWidth, frame.renderHeight, frame.fov, frame.aperture, frame.focusDist, frame.dofMode]);
    if (lastOptics !== opticsKey) { opticsEpoch++; lastOptics = opticsKey; }
    if (lastTransport !== transportKey) { transportEpoch++; lastTransport = transportKey; }
    if (opticsEpoch > 0xfffffffe || transportEpoch > 0xfffffffe) throw RangeError('Optical game epoch exhausted');
    const pose = pending.pose;
    const support = snapshotOpticalSceneSupport({ scene, pose, cameraPosition: position,
      headlamp: { position: xyz(frame.playerLightPos), radius: frame.playerLightSpot?.lampRadius ?? .05,
        intensity: frame.playerLightIntensity } });
    const compatible = !!previous && previous.renderer === renderer && pose.previousValid
      && previous.generation + 1 === pose.generation && previous.opticsKey === opticsKey
      && previous.transportKey === transportKey && scene.motionValid === true;
    const previousCamera = compatible ? { ...previous.camera,
      position: previous.worldPosition.map((v, i) => v - origin[i]) } : null;
    const dynamicBounds = [
      ...(support.character.changed ? [support.character] : []),
      ...support.spheres.filter(sphere => !sameBox(sphere.current, sphere.previous)),
    ];
    const casterOverflow = dynamicBounds.length > 32;
    let reactivePlan = planOpticalReactiveSupport({ camera, previousCamera,
      sceneClearanceLowerBound: support.clearance, dynamicBounds: casterOverflow ? [] : dynamicBounds, lights: support.lights,
      receiverPlanes: support.receiverPlanes, planesComplete: support.planesComplete,
      historyAvailable: compatible, maxDilationRadius: 16383,
      features: { reflections: frame.enableReflections >= .5, indirect: false, transmission: false, participatingMedia: false } });
    const fullReasons = casterOverflow ? ['dynamic-caster-work-limit'] : [];
    if (dynamicBounds.length && frame.enableSun >= .5 && frame.sunIntensity > .001)
      fullReasons.push('unqualified-directional-shadow-support');
    if (fullReasons.length) {
      // Finite emitter bounds do not enclose directional-light shadow changes.
      const frameBytes = reactivePlan.frameBytes.slice(), words = new Uint32Array(frameBytes.buffer);
      words[4] = 0; words[5] = 0; words[6] |= 1;
      const fullRect = [0, 0, camera.width, camera.height];
      reactivePlan = { ...reactivePlan, global: true, frameBytes, radii: [0, 0],
        rects: [fullRect], rectCount: 1, rectBytes: new Uint8Array(new Uint32Array(fullRect).buffer),
        tileBytes: new Uint32Array(reactivePlan.tileBytes.length), reasons: [...reactivePlan.reasons, ...fullReasons] };
    }
    const index = pose.generation - 1;
    const opticalFrame = { pose, frame: { generation: pose.generation, viewId: 'mono', sceneEpoch: 1,
      opticsEpoch, transportEpoch, originEpoch: 1 },
      sequence: { sampleIndex: index % 64, count: 64, seed: Math.floor(index / 64) },
      reactivePlan, staticWorld: true, spheres: true };
    // Lab's world basis is fixed. Camera-relative rebasing is represented by
    // previous camera and previous geometry in the CURRENT render origin.
    pending.metadata = { renderer, generation: pose.generation, camera, worldPosition: position.map((v, i) => v + origin[i]),
      opticsKey, transportKey };
    pending.summary = { global: reactivePlan.global, reasons: [...reactivePlan.reasons],
      dynamicCasters: dynamicBounds.length, clearance: support.clearance, planesComplete: support.planesComplete };
    packet.render.opticalFrame = opticalFrame;
    return opticalFrame;
  }
  function commit() {
    if (!pending?.metadata) throw Error('Only a submitted optical packet can advance planner history');
    previous = pending.metadata; lastSummary = pending.summary; pending = null;
  }
  function discard() { pending = null; previous = null; }
  return { beforeUpdate, canPresent, snapshotAfterUpdate, buildPacket, commit, discard,
    dispose() { if (closed) return; disableCharacter(); closed = true; },
    getStatus: () => ({ active, closed, reason, preparing: !!preparation, generation,
      failure: failure ?? null, pending: !!pending, support: pending?.summary ?? lastSummary,
      lastSubmittedGeneration: previous?.generation ?? null }) };
}
