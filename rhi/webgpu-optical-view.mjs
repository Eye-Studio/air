import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createWebGPUOpticalCameraGraph } from './webgpu-optical-camera-graph.mjs';
import { createWebGPUOpticalPresentation } from './webgpu-optical-presentation.mjs';

/** Demand-only production shader registry adapter. Never mutates the ordinary
 * ray factories. Scene buffers/targets remain borrowed from the renderer. */
export function createWebGPUOpticalView({ root, device, params, sceneLayout, features,
  width, height, capacity, maxBytes, maxInFlightFrames, admitCompile, saveSource } = {}) {
  params = { ...params }; features = { ...features }; capacity = capacity?.slice();
  let graph, presenter, preparation, disposal, closed = false, requested = false, failure;
  const live = () => { if (closed || failure) throw Error('Optical view unavailable'); };
  function prepare({ enabled = false } = {}) {
    live(); if (typeof enabled !== 'boolean') throw TypeError('Explicit optical view demand required');
    requested = enabled;
    if (!enabled) return graph ? dispose().then(() => false) : Promise.resolve(false);
    if (graph?.getStatus().ready && presenter?.getStatus().ready) return Promise.resolve(true);
    if (preparation) return preparation;
    preparation = Promise.resolve().then(async () => {
      if (closed || !requested) return false;
      const h = withApertureLensState(withCharacterBvhVisibility({ window: root,
        ray: root?.EngineShaderChunks?.webgpuRay, manifest: root?.EngineRayPassManifest,
        builder: root?.EngineGlassTransportBuilder, lightingBuilder: root?.EngineLightingStageBuilder }));
      graph = createWebGPUOpticalCameraGraph({ device, h, params, features, sceneLayout,
        width, height, capacity, maxBytes, maxInFlightFrames, admitCompile, saveSource, bindingCache: true });
      presenter = createWebGPUOpticalPresentation({ device, h, params, sceneLayout, admitCompile,
        saveSource: saveSource ? (id, code) => saveSource(`output-${id}`, code) : undefined });
      if (!await graph.prepare({ enabled: true }) || closed || !requested) return false;
      return await presenter.prepare({ enabled: true }) && !closed && requested;
    }).catch(error => { failure ||= error; throw error; }).finally(() => { preparation = null; });
    preparation.catch(() => {}); return preparation;
  }
  function encode({ scene, focus, eyeOffsetX, postDof, postTemporal, lateRaster, ...input } = {}) {
    live();
    if (!requested || !graph?.getStatus().ready || !presenter?.getStatus().ready)
      throw Error('Optical view not ready');
    // Ownership rejection must precede graph writes/dispatches.
    if (eyeOffsetX !== 0 || postDof !== false || postTemporal !== false || lateRaster !== false)
      throw Error('Exclusive mono optical output ownership required');
    const ticket = graph.encode(input);
    try {
      ticket.present({ presenter, scene, focus, eyeOffsetX, postDof, postTemporal, lateRaster });
      return ticket;
    } catch (error) { ticket.discard(); failure ||= error; throw error; }
  }
  function dispose() {
    if (disposal) return disposal;
    closed = true; requested = false; presenter?.dispose();
    disposal = Promise.resolve(graph?.dispose()); disposal.catch(() => {}); return disposal;
  }
  return { prepare, encode, dispose, getStatus: () => ({ requested, closed,
    ready: !closed && !failure && !!graph?.getStatus().ready && !!presenter?.getStatus().ready,
    failure: failure ? String(failure.message ?? failure) : null,
    graph: graph?.getStatus() ?? null, presentation: presenter?.getStatus() ?? null }) };
}
