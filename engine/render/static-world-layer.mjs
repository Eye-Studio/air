import {estimateAtmosphereSkyBoundary} from './atmosphere-sky-boundary.mjs';
import {selectMeshClusterRanges} from './mesh-clusters.mjs';
import {isForestLodEnabled,selectForestLodRanges} from './forest-lod.mjs';
import {
  FOREST_TILE_LOD_HOST_MAX_RANGES,
  FOREST_TILE_PLAN_VERSION,
  FOREST_TILE_SHARED_VERSION,
  isForestTileLodEnabled,
  planForestTileLodCommands,
} from './forest-tile-lod.mjs';

/** Host Sun-caster boundary: rhi/webgpu.js prepareStaticSunShadows admits one
 * {anchor,axes,bounds} only. Multi-tile lit acceptance is withheld here rather
 * than silently reusing that single-anchor transform for other tile models. */
export const FOREST_TILE_SUN_CASTER_HOST_BOUNDARY =
  'rhi/webgpu.js::prepareStaticSunShadows(single-anchor)';

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function worldVectorToForestLocal(world, axes) {
  return {
    east: dot3(world, axes[0]),
    up: dot3(world, axes[1]),
    north: -dot3(world, axes[2]),
  };
}

function composeAxesLocalModel(axes, localModel) {
  const out = new Float32Array(16);
  for (let i = 0; i < 3; i++) out.set(axes[i], i * 4);
  const tx = localModel[12], ty = localModel[13], tz = localModel[14];
  out[12] = tx * axes[0][0] + ty * axes[1][0] + tz * axes[2][0];
  out[13] = tx * axes[0][1] + ty * axes[1][1] + tz * axes[2][1];
  out[14] = tx * axes[0][2] + ty * axes[1][2] + tz * axes[2][2];
  out[15] = 1;
  return out;
}

function cloneFrameWithModel(baseWords, model, previousModel, motion) {
  const words = baseWords.slice();
  words.set(model, 16);
  words.set(model, 32);
  words.set(motion && previousModel ? previousModel : model, 80);
  words[98] = motion && previousModel ? 1 : 0;
  return words;
}

function validateMeshIndex(name, index, meshes, reserved) {
  if (index === null || index === undefined) return null;
  if (!Number.isSafeInteger(index) || index < 0 || index >= meshes.length || reserved.has(index))
    throw TypeError(`${name} must name a distinct uploaded mesh`);
  reserved.add(index);
  return index;
}

/** Compact bounded draw ranges from an accepted tile submission (not a desired plan). */
function freezeAcceptedDrawRanges(ranges) {
  if (!Array.isArray(ranges) || ranges.length === 0) return Object.freeze([]);
  return Object.freeze(ranges.map((range) => Object.freeze({
    firstIndex: range.firstIndex,
    indexCount: range.indexCount,
  })));
}

function freezeAcceptedTileCommand(command) {
  const selection = command.selection;
  return Object.freeze({
    tileId: command.tileId,
    runs: command.runs,
    high: freezeAcceptedDrawRanges(selection.highRanges),
    simplified: freezeAcceptedDrawRanges(selection.simplifiedRanges),
    voxel: freezeAcceptedDrawRanges(selection.voxelRanges),
    aggregate: freezeAcceptedDrawRanges(selection.aggregateRanges),
  });
}

/** Static local mesh anchored in F64 world coordinates. RHI owns the uploaded
 * mesh; this layer owns only presented per-view transform history. */
export function createStaticWorldLayer({
  mesh, meshes = [mesh], anchor, axes, makeViewProjection, atmosphereDomain, meshClusters, meshLod, meshTileLod,
} = {}) {
  if (!Array.isArray(meshes) || meshes.length < 1 || meshes.length > 16 || meshes.some(m => !m || typeof m !== 'object') || new Set(meshes).size !== meshes.length)
    throw TypeError('Static layer requires1..16 distinct mesh handles');
  meshes = meshes.slice();
  if (meshClusters !== undefined && (!Array.isArray(meshClusters) || meshClusters.length !== meshes.length
    || meshClusters.some(c => c !== null && !Array.isArray(c)))) throw TypeError('One cluster list or null per static mesh required');
  const clusters = meshClusters === undefined ? meshes.map(() => null) : structuredClone(meshClusters);
  let lod = null;
  if (meshLod !== undefined && meshLod !== null) {
    if (typeof meshLod !== 'object' || meshLod.hierarchy?.version !== 'forest-hierarchical-lod-v1'
      || !Number.isSafeInteger(meshLod.meshIndex) || meshLod.meshIndex < 0 || meshLod.meshIndex >= meshes.length)
      throw TypeError('Optional meshLod requires forest-hierarchical-lod-v1 and meshIndex');
    lod = {
      meshIndex: meshLod.meshIndex,
      hierarchy: meshLod.hierarchy,
      enabled: isForestLodEnabled(meshLod),
      maxPixelError: meshLod.maxPixelError ?? 1,
      enterPixels: meshLod.enterPixels,
      exitPixels: meshLod.exitPixels,
      maxRanges: Number.isSafeInteger(meshLod.maxRanges) ? meshLod.maxRanges : undefined,
      simplifiedMeshIndex: Number.isSafeInteger(meshLod.simplifiedMeshIndex) ? meshLod.simplifiedMeshIndex : null,
      voxelMeshIndex: Number.isSafeInteger(meshLod.voxelMeshIndex) ? meshLod.voxelMeshIndex : null,
      aggregateMeshIndex: Number.isSafeInteger(meshLod.aggregateMeshIndex) ? meshLod.aggregateMeshIndex : null,
      voxelBricks: meshLod.voxelBricks instanceof Map ? meshLod.voxelBricks : null,
      aggregateProxies: meshLod.aggregateProxies instanceof Map ? meshLod.aggregateProxies : null,
      state: new Map(),
    };
    if (lod.simplifiedMeshIndex !== null && (lod.simplifiedMeshIndex < 0 || lod.simplifiedMeshIndex >= meshes.length
      || lod.simplifiedMeshIndex === lod.meshIndex))
      throw TypeError('simplifiedMeshIndex must name a distinct uploaded mesh');
    if (lod.voxelMeshIndex !== null && (lod.voxelMeshIndex < 0 || lod.voxelMeshIndex >= meshes.length
      || lod.voxelMeshIndex === lod.meshIndex || lod.voxelMeshIndex === lod.simplifiedMeshIndex))
      throw TypeError('voxelMeshIndex must name a distinct uploaded mesh');
    if (lod.aggregateMeshIndex !== null && (lod.aggregateMeshIndex < 0 || lod.aggregateMeshIndex >= meshes.length
      || lod.aggregateMeshIndex === lod.meshIndex || lod.aggregateMeshIndex === lod.simplifiedMeshIndex
      || lod.aggregateMeshIndex === lod.voxelMeshIndex))
      throw TypeError('aggregateMeshIndex must name a distinct uploaded mesh');
  }

  let tileLod = null;
  if (meshTileLod !== undefined && meshTileLod !== null) {
    if (lod && lod.enabled && isForestTileLodEnabled(meshTileLod))
      throw TypeError('meshLod and meshTileLod cannot both be enabled');
    if (typeof meshTileLod !== 'object' || meshTileLod.shared?.version !== FOREST_TILE_SHARED_VERSION
      || !Array.isArray(meshTileLod.tiles) || meshTileLod.tiles.length < 1
      || !Number.isSafeInteger(meshTileLod.meshIndex) || meshTileLod.meshIndex < 0 || meshTileLod.meshIndex >= meshes.length)
      throw TypeError('Optional meshTileLod requires shared-geometry-v1, tiles and meshIndex');
    const reserved = new Set([meshTileLod.meshIndex]);
    const tileCount = meshTileLod.tiles.length;
    const litAcceptance = meshTileLod.litAcceptance === true && tileCount === 1;
    tileLod = {
      enabled: isForestTileLodEnabled(meshTileLod),
      shared: meshTileLod.shared,
      tiles: meshTileLod.tiles.slice(),
      meshIndex: meshTileLod.meshIndex,
      simplifiedMeshIndex: validateMeshIndex('simplifiedMeshIndex', meshTileLod.simplifiedMeshIndex, meshes, reserved),
      voxelMeshIndex: validateMeshIndex('voxelMeshIndex', meshTileLod.voxelMeshIndex, meshes, reserved),
      aggregateMeshIndex: validateMeshIndex('aggregateMeshIndex', meshTileLod.aggregateMeshIndex, meshes, reserved),
      maxPixelError: meshTileLod.maxPixelError ?? 2,
      enterPixels: meshTileLod.enterPixels,
      exitPixels: meshTileLod.exitPixels,
      maxRanges: Number.isSafeInteger(meshTileLod.maxRanges)
        ? meshTileLod.maxRanges
        : FOREST_TILE_LOD_HOST_MAX_RANGES,
      conservativeViewAdmission: meshTileLod.conservativeViewAdmission === true,
      litAcceptance,
      sunCasterContract: litAcceptance
        ? Object.freeze({
          mode: 'single-anchor-matches-one-tile',
          litAcceptance: true,
          hostBoundary: FOREST_TILE_SUN_CASTER_HOST_BOUNDARY,
        })
        : Object.freeze({
          mode: 'withheld-multi-tile',
          litAcceptance: false,
          hostBoundary: FOREST_TILE_SUN_CASTER_HOST_BOUNDARY,
          reason: 'Host prepareStaticSunShadows owns one anchor/axes/bounds caster; per-tile caster instances are not represented. Lit acceptance withheld.',
        }),
      state: new Map(),
      lastPlanByView: new Map(),
      lastCoverage: null,
      submittedCoverage: null,
      // Accepted-draw command witness only; allocated on commit of accepted views (not rejected plans).
      submittedCommands: null,
    };
    if (tileLod.maxRanges < 1 || tileLod.maxRanges > FOREST_TILE_LOD_HOST_MAX_RANGES)
      throw RangeError('Forest tile layer uses the host 32 indexed-range budget only');
  }

  let boundaryUp = axes[1].slice(), boundaryHeight = 0;
  if (atmosphereDomain !== undefined) {
    const center = atmosphereDomain?.gravityCenter, radius = atmosphereDomain?.radiusMeters;
    if (!Array.isArray(center) || center.length !== 3 || !center.every(Number.isFinite)
      || !Array.isArray(anchor) || anchor.length !== 3 || !anchor.every(Number.isFinite)
      || !Number.isFinite(radius) || radius <= 0) throw TypeError('Finite static atmosphere domain center and positive radiusMeters required');
    // Subtract global F64 coordinates before any local/F32 geometry terms.
    const radial = anchor.map((v, i) => v - center[i]), distance = Math.hypot(...radial);
    if (!Number.isFinite(distance) || distance <= 0) throw RangeError('Static atmosphere anchor must be away from gravity center');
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
          const keys = ['x', 'y', 'z'], width = view.width ?? view.resolutionWidth ?? frame.renderWidth, height = view.height ?? view.resolutionHeight ?? frame.renderHeight, id = view.viewId ?? 'mono';
          const model = new Float32Array(16); for (let i = 0; i < 3; i++) model.set(axes[i], i * 4);
          model.set(anchor.map((v, i) => (v - view.renderOrigin[keys[i]]) - (view.camPos?.[keys[i]] ?? 0)), 12); model[15] = 1;
          const vp = makeViewProjection(view, frame.fov, width / height), old = previous.get(id), motion = !!old && !frame.resetMotionBlur && old.width === width && old.height === height;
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
          words.set(motion ? old.vp : vp, 64); words.set(motion ? old.model : model, 80); words.set([width, height, motion ? 1 : 0, view.x ?? 0], 96); words.set([view.y ?? 0, 0, 0, 0], 100);
          const pendingModels = { vp: vp.slice(), model: model.slice(), width, height, tileModels: null };
          let lodSelection = null;
          if (lod && lod.enabled) {
            lodSelection = selectForestLodRanges(lod.hierarchy, {
              model, viewProjection: vp, width, height,
              maxPixelError: lod.maxPixelError, enterPixels: lod.enterPixels, exitPixels: lod.exitPixels,
              maxRanges: lod.maxRanges, previous: lod.state.get(id) ?? null, voxelBricks: lod.voxelBricks,
              aggregateProxies: lod.aggregateProxies,
            });
            lod.state.set(id, { levels: lodSelection.levels });
          }
          const draws = [];
          const tileActive = tileLod && tileLod.enabled;
          const skipTreeMeshes = new Set();
          if (tileActive) {
            skipTreeMeshes.add(tileLod.meshIndex);
            if (tileLod.simplifiedMeshIndex !== null) skipTreeMeshes.add(tileLod.simplifiedMeshIndex);
            if (tileLod.voxelMeshIndex !== null) skipTreeMeshes.add(tileLod.voxelMeshIndex);
            if (tileLod.aggregateMeshIndex !== null) skipTreeMeshes.add(tileLod.aggregateMeshIndex);
          }
          for (let i = 0; i < meshes.length; i++) {
            if (tileActive && skipTreeMeshes.has(i)) continue;
            if (lod && lod.enabled && (i === lod.simplifiedMeshIndex || i === lod.voxelMeshIndex || i === lod.aggregateMeshIndex)) continue;
            if (lod && lod.enabled && i === lod.meshIndex) {
              draws.push({ mesh: meshes[i], frame: words, indexRanges: lodSelection.highRanges.slice() });
              continue;
            }
            draws.push(clusters[i] === null ? { mesh: meshes[i], frame: words } :
              { mesh: meshes[i], frame: words, indexRanges: selectMeshClusterRanges(clusters[i], vp, model) });
          }
          if (lod && lod.enabled && lod.simplifiedMeshIndex !== null && lodSelection.simplifiedRanges.length)
            draws.push({ mesh: meshes[lod.simplifiedMeshIndex], frame: words, indexRanges: lodSelection.simplifiedRanges.slice() });
          if (lod && lod.enabled && lod.voxelMeshIndex !== null && lodSelection.voxelRanges.length)
            draws.push({ mesh: meshes[lod.voxelMeshIndex], frame: words, indexRanges: lodSelection.voxelRanges.slice() });
          if (lod && lod.enabled && lod.aggregateMeshIndex !== null && lodSelection.aggregateRanges.length)
            draws.push({ mesh: meshes[lod.aggregateMeshIndex], frame: words, indexRanges: lodSelection.aggregateRanges.slice() });

          if (tileActive) {
            const cameraWorld = keys.map((k, i) => (view.renderOrigin[k] - anchor[i]) + (view.camPos?.[k] ?? 0));
            const cameraOrigin = worldVectorToForestLocal(cameraWorld, axes);
            const localRight = worldVectorToForestLocal([view.camRight.x, view.camRight.y, view.camRight.z], axes);
            const localUp = worldVectorToForestLocal([view.camUp.x, view.camUp.y, view.camUp.z], axes);
            const localForward = worldVectorToForestLocal([view.camForward.x, view.camForward.y, view.camForward.z], axes);
            const localView = {
              camRight: { x: localRight.east, y: localRight.up, z: -localRight.north },
              camUp: { x: localUp.east, y: localUp.up, z: -localUp.north },
              camForward: { x: localForward.east, y: localForward.up, z: -localForward.north },
            };
            const localVp = makeViewProjection(localView, frame.fov, width / height);
            const plan = planForestTileLodCommands({
              shared: tileLod.shared,
              tiles: tileLod.tiles,
              cameraOrigin,
              viewProjection: localVp,
              width,
              height,
              maxPixelError: tileLod.maxPixelError,
              enterPixels: tileLod.enterPixels,
              exitPixels: tileLod.exitPixels,
              maxRanges: tileLod.maxRanges,
              conservativeViewAdmission: tileLod.conservativeViewAdmission,
              previous: tileLod.state.get(id) ?? null,
            });
            tileLod.lastPlanByView.set(id, plan);
            const prevTiles = old?.tileModels instanceof Map ? old.tileModels : null;
            const nextTiles = new Map();
            let emittedRuns = 0;
            let distinctModels = 0;
            const modelSignatures = new Set();
            // Witness only for actually accepted submissions; rejected/desired plans stay null (no allocation).
            let acceptedCommandWitness = null;
            if (plan.ok === true && plan.version === FOREST_TILE_PLAN_VERSION) {
              const acceptedCommands = [];
              for (const command of plan.commands) {
                const worldModel = composeAxesLocalModel(axes, command.model);
                const sig = `${worldModel[12]}|${worldModel[13]}|${worldModel[14]}`;
                if (!modelSignatures.has(sig)) {
                  modelSignatures.add(sig);
                  distinctModels += 1;
                }
                nextTiles.set(command.tileId, worldModel.slice());
                const tileMotion = motion && prevTiles?.has(command.tileId);
                const tileFrame = cloneFrameWithModel(words, worldModel, prevTiles?.get(command.tileId), tileMotion);
                const selection = command.selection;
                if (selection.highRanges.length)
                  draws.push({
                    mesh: meshes[tileLod.meshIndex], frame: tileFrame, indexRanges: selection.highRanges.slice(),
                    tileId: command.tileId, forestTile: true,
                  });
                if (tileLod.simplifiedMeshIndex !== null && selection.simplifiedRanges.length)
                  draws.push({
                    mesh: meshes[tileLod.simplifiedMeshIndex], frame: tileFrame, indexRanges: selection.simplifiedRanges.slice(),
                    tileId: command.tileId, forestTile: true,
                  });
                if (tileLod.voxelMeshIndex !== null && selection.voxelRanges.length)
                  draws.push({
                    mesh: meshes[tileLod.voxelMeshIndex], frame: tileFrame, indexRanges: selection.voxelRanges.slice(),
                    tileId: command.tileId, forestTile: true,
                  });
                if (tileLod.aggregateMeshIndex !== null && selection.aggregateRanges.length)
                  draws.push({
                    mesh: meshes[tileLod.aggregateMeshIndex], frame: tileFrame, indexRanges: selection.aggregateRanges.slice(),
                    tileId: command.tileId, forestTile: true,
                  });
                emittedRuns += selection.stats.totalRuns;
                acceptedCommands.push(freezeAcceptedTileCommand(command));
              }
              acceptedCommandWitness = Object.freeze({
                source: 'accepted-forest-tile-draws',
                viewId: id,
                ok: true,
                plannedTiles: plan.stats.tileCount,
                coveredTrees: plan.stats.coveredTrees,
                totalRuns: emittedRuns,
                distinctModels,
                commands: Object.freeze(acceptedCommands),
              });
              tileLod.state.set(id, { historyByTileId: plan.historyByTileId });
            } else {
              // Fail closed: no tree draws for this view; do not invent casters or omit silently.
              tileLod.state.set(id, { historyByTileId: plan.historyByTileId ?? new Map() });
            }
            pendingModels.tileModels = nextTiles;
            tileLod.lastCoverage = Object.freeze({
              viewId: id,
              ok: plan.ok === true,
              reason: plan.ok === true ? null : (plan.reason ?? 'plan-failed'),
              message: plan.ok === true ? null : (plan.message ?? null),
              tileCount: tileLod.tiles.length,
              plannedTiles: plan.ok === true ? plan.stats.tileCount : 0,
              coveredTrees: plan.ok === true ? plan.stats.coveredTrees : 0,
              expectedTrees: plan.ok === true ? tileLod.shared.treeCount * plan.stats.tileCount : 0,
              totalRuns: emittedRuns,
              maxRanges: tileLod.maxRanges,
              distinctModels,
              sharedResidentBytes: tileLod.shared.residentBytes.total,
              litAcceptance: tileLod.litAcceptance,
              sunCasterContract: tileLod.sunCasterContract,
              gpuAcceptance: false,
            });
            pendingModels.tileCoverage = tileLod.lastCoverage;
            pendingModels.tileCommands = acceptedCommandWitness;
          }
          pending.set(id, pendingModels);
          return draws;
        },
        commit() {
          if (disposed || closed) throw Error('Static world frame expired');
          if (tileLod) {
            // Same-commit zip: coverage rows and accepted-command witnesses stay index-aligned.
            const submittedCoverage = [];
            const submittedCommands = [];
            for (const view of pending.values()) {
              if (!view.tileCoverage) continue;
              submittedCoverage.push(view.tileCoverage);
              submittedCommands.push(view.tileCommands ?? null);
            }
            tileLod.submittedCoverage = submittedCoverage;
            tileLod.submittedCommands = submittedCommands;
          }
          previous = pending;
          closed = true;
        },
        discard() { closed = true; pending.clear(); },
      };
    },
    forestTileSubmittedCoverage() { return tileLod?.submittedCoverage?.slice() ?? null; },
    /** Same-commit accepted draw-range witness (null entries when that view rejected). */
    forestTileSubmittedCommands() { return tileLod?.submittedCommands?.slice() ?? null; },
    forestTileLodStatus() {
      if (!tileLod) return null;
      return Object.freeze({
        enabled: tileLod.enabled,
        tileCount: tileLod.tiles.length,
        maxRanges: tileLod.maxRanges,
        litAcceptance: tileLod.litAcceptance,
        sunCasterContract: tileLod.sunCasterContract,
        lastCoverage: tileLod.lastCoverage,
        lastPlans: Object.freeze([...tileLod.lastPlanByView.entries()].map(([viewId, plan]) => Object.freeze({
          viewId,
          ok: plan?.ok === true,
          reason: plan?.ok === true ? null : (plan?.reason ?? null),
          totalRuns: plan?.stats?.totalRuns ?? 0,
          tileCount: plan?.stats?.tileCount ?? 0,
        }))),
      });
    },
    dispose() {
      disposed = true; previous.clear();
      if (lod) lod.state.clear();
      if (tileLod) { tileLod.state.clear(); tileLod.lastPlanByView.clear(); }
    },
  };
}
