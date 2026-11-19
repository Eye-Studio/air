import {estimateAtmosphereSkyBoundary} from './atmosphere-sky-boundary.mjs';
import {
  createForestVisibilityScratch,
  selectForestVisibleRangesHierarchical,
} from './forest-visible-ranges.mjs';

/** Static local mesh anchored in F64 world coordinates. RHI owns the uploaded
 * mesh; this layer owns only presented per-view transform history. Optional
 * forestVisible (QA) attaches per-view color drawRanges from a prebaked
 * hierarchy; shadows stay on the full uploaded mesh elsewhere. */
export function createStaticWorldLayer({
  mesh, meshes = [mesh], anchor, axes, makeViewProjection, atmosphereDomain,
  forestVisible = null,
} = {}) {
  if (!Array.isArray(meshes) || meshes.length < 1 || meshes.length > 16
    || meshes.some(m => !m || typeof m !== 'object') || new Set(meshes).size !== meshes.length)
    throw TypeError('Static layer requires1..16 distinct mesh handles');
  meshes = meshes.slice();
  let forestHierarchy = null, forestScratch = null, forestMesh = null, forestMaxRanges;
  if (forestVisible != null) {
    if (!forestVisible.hierarchy || forestVisible.forestMesh == null)
      throw TypeError('forestVisible requires hierarchy and forestMesh');
    if (!meshes.includes(forestVisible.forestMesh))
      throw TypeError('forestVisible.forestMesh must be one of the static meshes');
    forestHierarchy = forestVisible.hierarchy;
    forestMesh = forestVisible.forestMesh;
    forestScratch = forestVisible.scratch
      && forestVisible.scratch.marks?.length === forestHierarchy.unitCount
      && forestVisible.scratch.stack?.length >= forestHierarchy.nodeCount
      ? forestVisible.scratch
      : createForestVisibilityScratch(forestHierarchy);
    forestMaxRanges = forestVisible.maxRanges;
  }
  let boundaryUp = axes[1].slice(), boundaryHeight = 0;
  if (atmosphereDomain !== undefined) {
    const center = atmosphereDomain?.gravityCenter, radius = atmosphereDomain?.radiusMeters;
    if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite)
      || !Array.isArray(anchor) || anchor.length !== 3 || !anchor.every(Number.isFinite)
      || !Number.isFinite(radius) || radius <= 0)
      throw TypeError('Finite static atmosphere domain center and positive radiusMeters required');
    // Subtract global F64 coordinates before any local/F32 geometry terms.
    const radial = anchor.map((v, i) => v - center[i]), distance = Math.hypot(...radial);
    if (!Number.isFinite(distance) || distance <= 0)
      throw RangeError('Static atmosphere anchor must be away from gravity center');
    boundaryHeight = distance - radius;
    boundaryUp = radial.map(v => v / distance);
  }
  let previous = new Map(), disposed = false;
  return {
    captureFrame() {
      if (disposed) throw Error('Static world layer disposed');
      const pending = new Map(); let closed = false;
      return {
        createForView(view, frame) {
          if (disposed || closed) throw Error('Static world frame expired');
          const keys = ['x', 'y', 'z'],
            width = view.width ?? view.resolutionWidth ?? frame.renderWidth,
            height = view.height ?? view.resolutionHeight ?? frame.renderHeight,
            id = view.viewId ?? 'mono';
          const model = new Float32Array(16); for (let i = 0; i < 3; i++) model.set(axes[i], i * 4);
          model.set(anchor.map((v, i) => (v - view.renderOrigin[keys[i]]) - (view.camPos?.[keys[i]] ?? 0)), 12); model[15] = 1;
          const vp = makeViewProjection(view, frame.fov, width / height),
            old = previous.get(id),
            motion = !!old && !frame.resetMotionBlur && old.width === width && old.height === height;
          const words = new Float32Array(104); words.set(vp); words.set(model, 16); words.set(model, 32);
          const sun = keys.map(k => frame.sunDir[k]), length = Math.hypot(...sun); for (let i = 0; i < 3; i++) sun[i] /= Math.max(length, 1e-10);
          const heightSun = axes[1].reduce((s, v, i) => s + v * sun[i], 0);
          const light = frame.enableSun && heightSun > 0 ? frame.sunIntensity * .06 : 0;
          const sky = estimateAtmosphereSkyBoundary({
            sunDirection: sun, up: boundaryUp, sunIntensity: frame.sunIntensity,
            enableSun: !!frame.enableSun, enableAtmosphere: frame.enableAtmosphere > 0.5,
            density: frame.atmosphereDensity ?? 1, height: boundaryHeight,
          });
          words.set([0, 0, 0, 0], 48); words.set([...sun, .9], 52); words.set([light, light * .98, light * .94, 0], 56);
          words.set([...sky, 0], 60);
          words.set(motion ? old.vp : vp, 64); words.set(motion ? old.model : model, 80);
          words.set([width, height, motion ? 1 : 0, view.x ?? 0], 96); words.set([view.y ?? 0, 0, 0, 0], 100);
          pending.set(id, { vp: vp.slice(), model: model.slice(), width, height });
          return meshes.map(handle => {
            const draw = { mesh: handle, frame: words };
            if (forestHierarchy && handle === forestMesh) {
              const opts = { scratch: forestScratch };
              if (forestMaxRanges !== undefined) opts.maxRanges = forestMaxRanges;
              // Current per-view vp/model only; motion history stays in words[64..].
              const selection = selectForestVisibleRangesHierarchical(
                forestHierarchy, words.subarray(0, 16), words.subarray(16, 32), opts);
              draw.drawRanges = selection.ranges;
              draw.forestVisibleSelection = selection;
            }
            return draw;
          });
        },
        commit() { if (disposed || closed) throw Error('Static world frame expired'); previous = pending; closed = true; },
        discard() { closed = true; pending.clear(); },
      };
    },
    dispose() {
      disposed = true;
      previous.clear();
      forestHierarchy = null;
      forestScratch = null;
      forestMesh = null;
    },
  };
}
