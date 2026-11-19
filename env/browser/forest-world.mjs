import {createForestScene} from '../../engine/game/forest-scene.mjs';
import {createStaticWorldLayer} from '../../engine/render/static-world-layer.mjs';
import {
  buildForestVisibleHierarchy,
  buildForestVisibleUnits,
  createForestVisibilityScratch,
} from '../../engine/render/forest-visible-ranges.mjs';

/**
 * Default-off QA gate for ordinary browser forest color drawRanges.
 * Enable with URL `?forestHierarchyRanges=1`, injected `true`, or
 * `globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__ === true`. Never host-default.
 */
export function forestHierarchyRangesQaEnabled({
  search,
  injected,
  locationSearch = typeof globalThis !== 'undefined' ? globalThis.location?.search : undefined,
} = {}) {
  if (injected === true || injected === false) return injected;
  if (typeof globalThis !== 'undefined') {
    if (globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__ === true) return true;
    if (globalThis.__AIR_FOREST_HIERARCHY_RANGES_QA__ === false) return false;
  }
  const raw = search ?? locationSearch ?? '';
  if (typeof raw !== 'string') return false;
  const query = raw === '' || raw.startsWith('?') ? raw : `?${raw}`;
  try {
    return new URLSearchParams(query).get('forestHierarchyRanges') === '1';
  } catch {
    return false;
  }
}

export async function createForestWorld({
  rhi, forest, math, signal, forestHierarchyRangesQa,
} = {}) {
  signal.throwIfAborted();
  const mesh = await rhi.uploadRigidMesh(forest.mesh, { colorURL: forest.textureURL, repeatTexture: true });
  signal.throwIfAborted();
  const ground = await rhi.uploadRigidMesh(forest.ground.groundMesh, { colorURL: 'assets/forest/ground.svg' });
  signal.throwIfAborted();
  const bounds = {
    min: forest.mesh.bounds.min.map((v, i) => Math.min(v, forest.ground.groundMesh.bounds.min[i])),
    max: forest.mesh.bounds.max.map((v, i) => Math.max(v, forest.ground.groundMesh.bounds.max[i])),
  };
  // Shadows keep the full uploaded casters; hierarchy never filters casters.
  await rhi.prepareStaticSunShadows([ground, mesh], {
    anchor: forest.anchor, axes: forest.axes, bounds, volume: forest.fog,
  });
  signal.throwIfAborted();
  await rhi.prepareLocalFog();
  signal.throwIfAborted();
  await rhi.prepareForestGrass?.({
    patch: forest.ground.patch, materialMesh: mesh, anchor: forest.anchor, axes: forest.axes,
    bounds: forest.ground.groundMesh.bounds,
  });
  signal.throwIfAborted();

  let forestVisible = null;
  if (forestHierarchyRangesQaEnabled({ injected: forestHierarchyRangesQa })) {
    const units = buildForestVisibleUnits({
      mesh: forest.mesh,
      trees: forest.trees,
      grassRange: forest.grassRange,
      boundsMode: 'authored',
    });
    const hierarchy = buildForestVisibleHierarchy(units);
    forestVisible = {
      hierarchy,
      scratch: createForestVisibilityScratch(hierarchy),
      forestMesh: mesh,
    };
  }

  return createStaticWorldLayer({
    meshes: [ground, mesh],
    anchor: ['x', 'y', 'z'].map(k => forest.anchor[k]),
    axes: forest.axes,
    atmosphereDomain: {
      gravityCenter: ['x', 'y', 'z'].map(k => forest.ground.spec.body.center[k]),
      radiusMeters: forest.ground.spec.body.radius,
    },
    forestVisible,
    makeViewProjection(view, fov, aspect) {
      const out = new Float32Array(16);
      math.mat4ViewProjRayMatch(out, view.camRight, view.camUp, view.camForward, fov, aspect, 1, .1, 1e7);
      return out;
    },
  });
}
if (typeof window !== 'undefined') {
  window.EngineForest = Object.freeze({
    createScene: createForestScene,
    createWorld: createForestWorld,
    hierarchyRangesQaEnabled: forestHierarchyRangesQaEnabled,
  });
}
