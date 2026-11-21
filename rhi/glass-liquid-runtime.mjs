import { createLiquidFluidGpu } from './liquid-fluid-gpu.mjs';
import { createLiquidSurfaceGpu } from './liquid-surface-gpu.mjs';
import { packLiquidSurfaceParameters } from '../engine/water/surface-field.mjs';
import { createIndexedSurfaceGpu } from './liquid-indexed-surface-gpu.mjs';
import { assembleIndexedGeometricWGSL } from '../shaders/compute/assemble-indexed-geometric.mjs';
import { loadLiquidIsoSources } from './liquid-iso-sources.mjs';
import { createLiquidSparseSurfaceGpu, createSparseSurfaceParameters } from './liquid-sparse-surface-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { packComponentCapParameters } from './liquid-component-caps-gpu.mjs';

/** Queue-ordered fluid -> coherent render field/pose, with no particle readback. */
export async function createGlassLiquidRuntime(device, scene, sources, options = {}) {
  const copyArray = value => Array.isArray(value) || value instanceof Float32Array ? value.slice() : value;
  options = { ...options,bufferUsage:options.bufferUsage?Object.freeze({...options.bufferUsage}):undefined }; sources = { ...sources };
  if (options.isoCertification && typeof options.isoCertification === 'object') {
    const certification = options.isoCertification;
    options.isoCertification = {sources:{...certification.sources},config:{...certification.config,
      dimensions:copyArray(certification.config?.dimensions),glassDimensions:copyArray(certification.config?.glassDimensions)}};
  }
  scene = { ...scene, origin:scene?.origin ? {...scene.origin} : scene?.origin,
    // Surface specs are canonical, deeply frozen identities, not structural packets.
    surface:scene?.surface,
    dimensions:copyArray(scene?.dimensions),positions:copyArray(scene?.positions),velocities:copyArray(scene?.velocities),
    initialMotion:copyArray(scene?.initialMotion),initialVessel:copyArray(scene?.initialVessel),density:{...scene?.density},
  };
  options.signal?.throwIfAborted();
  const floorFilmScene = options.floorFilmScene === true;
  const model = options.surfaceModel ?? 'density';
  if (!['density','geometric','sparse-geometric'].includes(model)) throw new RangeError('unknown glass surface model');
  const geometric = model==='geometric';
  const sparse = model==='sparse-geometric';
  if (floorFilmScene) {
    if (!sparse) throw new RangeError('floorFilmScene requires sparse-geometric surface');
    if (options.isolatedComponents !== true || options.excludeIsolatedComponents !== true
      || options.analyticCaps !== true) {
      throw new RangeError('floorFilmScene requires isolated exclusion and analytic caps');
    }
  }
  if(options.isolatedComponents===true&&!sparse)throw RangeError('isolated components require sparse geometry');
  if(options.excludeIsolatedComponents===true&&(!sparse||options.isolatedComponents!==true))throw RangeError('isolated exclusion requires coupled sparse geometry');
  if(options.analyticCaps===true&&options.excludeIsolatedComponents!==true)throw RangeError('analytic caps require isolated exclusion');
  const authoredCount = scene.count;
  if (!geometric && options.isoCertification) throw new RangeError('iso certification requires the geometric surface model');
  if (!sources?.root || ((!geometric || sparse) && !sources?.surface)) throw new TypeError('glass runtime requires root and surface WGSL');
  const growDomain = options.growDomain ?? false;
  const fitDomain = options.fitSurfaceDomain ?? (!geometric && !sparse);
  const nodeCapacity = options.nodeCapacity ?? scene.surface?.nodeCount;
  let indexedSource;
  let sparseSources,sparseParameters;
  if(sparse) {
    if(options.excludeIsolatedComponents===true&&(typeof sources.tags!=='string'||!sources.tags.trim()))throw TypeError('component tags WGSL required');
    if(options.isolatedComponents===true&&(typeof sources.isolation!=='string'||!sources.isolation.trim()
      ||typeof sources.joint!=='string'||!sources.joint.trim()))throw TypeError('coupled sparse surface sources required');
    if(options.sparsePrototype!==true||growDomain!==false||fitDomain!==false||options.isoCertification) {
      throw new RangeError('sparse geometric runtime requires explicit prototype and rejects dense fitting/growth/iso certification');
    }
    sparseParameters=createSparseSurfaceParameters({pitch:scene.surface.step[0],...options.sparseSurface,
      geometry:createLiquidGeometricSpec({influenceM:scene.surface.support,particleVolumeM3:scene.surface.particleVolume})});
    sparseSources={topology:assembleLiquidSparseSupport(sources.sparseSupport,sources.surface),
      geometric:assembleLiquidSparseGeometric(sources.sparseGeometric,sources.geometricField),
      isolation:sources.isolation,joint:sources.joint,tags:sources.tags,caps:sources.caps};
    if(options.analyticCaps===true){
      if(typeof sources.caps!=='string'||!sources.caps.trim())throw TypeError('component caps WGSL required');
      packComponentCapParameters({floorY:scene.floorY,volumeM3:scene.surface.particleVolume,
        freeRadiusM:sparseParameters.geometry.radiusM,influenceM:sparseParameters.geometry.influenceM},0);
    }
  }
  if (geometric) {
    // Growth is density-only; reject explicitly instead of packing a fixed geometric domain.
    if (growDomain !== false) throw new RangeError('geometric runtime rejects surface domain growth');
    if (options.fixedGeometricDomain!==true || options.fitSurfaceDomain===true) {
      throw new RangeError('geometric runtime requires explicit fixed-domain prototype acceptance');
    }
    if (typeof sources.publication!=='string' || !sources.publication.trim()) throw new TypeError('geometric publication WGSL required');
    indexedSource=assembleIndexedGeometricWGSL(sources.geometricField,sources.geometricIndex,sources.geometricKernel);
  }
  // Shared pack invariants gate growth/fit before any fluid or surface GPU allocation.
  if(!sparse)packLiquidSurfaceParameters(scene.surface, scene.count, { withVessel: true, fitDomain, growDomain, nodeCapacity });
  if (scene.coordinateSpace !== 'solver-local' || !scene.dimensions || scene.dimensions.length !== 4) throw new TypeError('glass runtime needs authored local scene data');
  if (!scene.origin || !['x', 'y', 'z'].every(k => Number.isFinite(scene.origin[k]))) throw new TypeError('glass runtime needs finite world origin');
  const origin = Object.freeze({ ...scene.origin }), dimensions = Object.freeze(Array.from(scene.dimensions, Math.fround));
  if (dimensions.some(n => !Number.isFinite(n) || n <= 0) || dimensions[1] <= dimensions[0] || dimensions[3] >= dimensions[2]) throw new RangeError('glass runtime needs valid f32 vessel dimensions');
  if (!(scene.initialMotion instanceof Float32Array) || dimensions.some((n, k) => scene.initialMotion[k + 4] !== n)) throw new RangeError('initial collision/render vessel dimensions differ');
  const capFloor=options.analyticCaps===true?Math.fround(scene.floorY):null;
  const capFloorMatches=p=>p[11]===capFloor&&p[15]===1&&p[23]===1;
  if(options.analyticCaps===true&&!capFloorMatches(scene.initialMotion))throw RangeError('initial collision/render cap floor differs');
  const density = Object.freeze({ ...scene.density });
  let isoCertification = options.isoCertification;
  if (isoCertification === true) {
    const config = {dimensions:scene.surface.dimensions.slice(),glassDimensions:Array.from(dimensions),floorY:scene.floorY,
      particleCount:authoredCount,particleVolumeM3:scene.surface.particleVolume};
    isoCertification = {sources:await loadLiquidIsoSources({fetch:options.fetch,signal:options.signal}),config};
  }
  options.signal?.throwIfAborted();
  const fluidOptions = {
    ...options,
    capillarity: options.capillarity ?? scene.capillarity,
    capacity: Math.max(1, authoredCount),
    bucketCount: options.bucketCount ?? 4096,
  };
  if (floorFilmScene) {
    const particleRadiusM = Math.fround(scene.radius);
    Object.assign(fluidOptions, {
      floorContactEvidence: true,
      floorFilmDeposit: true,
      floorFilmDepositField: true,
      floorFilmScene: true,
      floorFilmGameplayRetention: true,
      particleVolumeM3: scene.surface.particleVolume,
      particleRadiusM,
      // Grounded band: support height + one radius above floor (local meters).
      floorFilmGroundedClearanceM: Math.fround(particleRadiusM * 2),
      floorFilmSettleSpeedThresholdMps: options.floorFilmSettleSpeedThresholdMps,
      depositCapacity: options.depositCapacity ?? Math.max(1, authoredCount),
      floorFilmSceneId: scene.id ?? 'glass-liquid',
      floorFilmCellSizeM: scene.surface.step?.[0] ?? sparseParameters?.pitch ?? 0.008,
      floorFilmFloorY: scene.floorY,
      floorFilmPose: Object.freeze({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }),
    });
  }
  const fluid = await createLiquidFluidGpu(device, sources, fluidOptions);
  let surface;
  try {
    options.signal?.throwIfAborted();
    if (sparse) {
      surface=await createLiquidSparseSurfaceGpu(device,sparseSources,{...sparseParameters,
        isolatedComponents:options.isolatedComponents,
        excludeIsolatedComponents:options.excludeIsolatedComponents,
        analyticCaps:options.analyticCaps,floorY:scene.floorY,
        // Deposit-retired slots (position.w==0) must leave the suspended/published surface.
        skipInactiveSlots:floorFilmScene===true,
        signal:options.signal,bufferUsage:options.bufferUsage,shaderStageCompute:options.shaderStageCompute});
    } else if (geometric) {
      const indexed = await createIndexedSurfaceGpu(device,{
        indexedSource,publicationSource:sources.publication,maxParticles:Math.max(1,authoredCount),
        isoCertification,
        bucketCount:options.bucketCount ?? 4096,
        spec:{min:scene.surface.min,step:scene.surface.step,dimensions:scene.surface.dimensions,
          influenceM:scene.surface.support,particleVolumeM3:scene.surface.particleVolume,isoLevel:options.geometricIsoLevel ?? 0},
      },options);
      surface={nodeCount:indexed.nodeCount,reconstruct:(positions,count,vessel) => indexed.update({particles:positions,particleCount:count,vessel}),
        get isoState() { return indexed.isoState; },
        dispose:() => indexed.dispose()};
    } else {
      surface = await createLiquidSurfaceGpu(device, sources.surface, scene.surface, { ...options, fitDomain, growDomain, nodeCapacity });
    }
    options.signal?.throwIfAborted();
    fluid.upload(scene.positions, scene.velocities, scene.initialVessel, authoredCount);
    const initial = surface.reconstruct(fluid.positions, fluid.count, fluid.vessel);
    let dead = false, disposal = null;
    const domainMode = sparse ? 'sparse' : growDomain === true ? 'grow' : fitDomain ? 'fit' : 'fixed';
    const renderData = Object.freeze({ field: initial.field, status: initial.status, origin, dimensions, coordinateSpace: 'solver-local',
      // Renderer MUST take pose/clock from field header4..6, not current fluid.vessel.
      poseHeaderVec4: 4,surfaceModel:model,domainMode,
      components:sparse?surface.components:null,
      componentModel:options.analyticCaps===true?'mass-cap':'classification',
      isoState: surface.isoState ?? null,
      floorFilmScene,
      floorFilmPacket: floorFilmScene ? fluid.floorFilmPacket : null,
      floorFilmFieldStatus: floorFilmScene ? fluid.floorFilmFieldStatus : null,
      feedbackOptions:sparse?sparseParameters:Object.freeze({expectedModel:geometric ? 2 : 1,
        geometricNodeCapacity:geometric ? surface.nodeCount : 4096}) });
    return Object.freeze({
      initialized: initial.completion,
      get renderData() { if (dead) throw new Error('glass runtime disposed'); return renderData; },
      get floorFilmScene() { if (dead) throw new Error('glass runtime disposed'); return floorFilmScene; },
      submitFrame(packets, frameOptions = {}) {
        if (dead) throw new Error('glass runtime disposed');
        if (!Array.isArray(packets) || packets.some(p => !(p instanceof Float32Array) || p.length !== 28 || dimensions.some((n, k) => p[k + 4] !== n))) throw new RangeError('frame collision/render vessel dimensions differ');
        if(options.analyticCaps===true&&!Array.from(packets).every(p=>p&&capFloorMatches(p)))throw RangeError('frame collision/render cap floor differs');
        if (!floorFilmScene) {
          const simulation = fluid.stepFrame(packets, density);
          const reconstructed = surface.reconstruct(simulation.positions, simulation.count, simulation.vessel);
          return Object.freeze({ simulation, render: reconstructed, renderData });
        }
        // Coherent private batch: root frame → gameplay-settle deposit → field → submit.
        // Scene hands off the settle policy; GPU uses same-step contact + committed
        // velocity (no host readback). Explicit requestBits remain an optional veto.
        const encoded = fluid.encodeFloorFilmSceneFrame(packets, density, {
          requestBits: frameOptions.requestBits,
          retentionPolicy: frameOptions.retentionPolicy
            ?? fluid.floorFilmGameplayRetentionPolicy,
          gameplayRetention: true,
          sceneId: scene.id ?? 'glass-liquid',
          pose: frameOptions.pose ?? Object.freeze({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }),
          cellSizeM: scene.surface.step?.[0] ?? sparseParameters?.pitch ?? 0.008,
          floorY: scene.floorY,
          maxCells: fluid.depositCapacity,
        });
        fluid.submitFloorFilmBatch(encoded.batch, encoded.uniforms);
        const simulation = Object.freeze({
          status: encoded.status,
          positions: encoded.positions,
          velocities: encoded.velocities,
          vessel: encoded.vessel,
          count: encoded.count,
          revision: encoded.revision,
          floorFilmPacket: encoded.floorFilmPacket,
          floorFilmFieldStatus: encoded.floorFilmFieldStatus,
          requestBitsAbsentMeansZero: encoded.requestBitsAbsentMeansZero,
          gameplayRetention: encoded.gameplayRetention,
          retentionPolicy: encoded.retentionPolicy,
          noHostReadback: true,
        });
        // Suspended/published surface skips deposit-retired w==0 slots (skipInactiveSlots).
        const reconstructed = surface.reconstruct(simulation.positions, simulation.count, simulation.vessel);
        return Object.freeze({
          simulation,
          render: reconstructed,
          renderData,
          floorFilmPacket: encoded.floorFilmPacket,
          floorFilmFieldStatus: encoded.floorFilmFieldStatus,
          retentionPolicy: encoded.retentionPolicy,
          gameplayRetention: encoded.gameplayRetention,
        });
      },
      dispose() {
        dead = true;
        if (!disposal) disposal = Promise.allSettled([
          Promise.resolve().then(() => surface.dispose()),
          Promise.resolve().then(() => fluid.dispose()),
        ]).then(results => {
          const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
          if (errors.length === 1) throw errors[0];
          if (errors.length) throw new AggregateError(errors, `glass runtime disposal: ${errors.map(error => error?.message ?? String(error)).join('; ')}`);
        }).catch(error => { disposal = null; throw error; });
        return disposal;
      },
    });
  } catch (error) {
    let retirement = null;
    const retireResources = () => {
      if (!retirement) retirement = Promise.allSettled([
        Promise.resolve().then(() => surface?.dispose()),
        Promise.resolve().then(() => fluid.dispose()),
      ]).then(results => {
        const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
        if (errors.length === 1) throw errors[0];
        if (errors.length) throw new AggregateError(errors, 'glass initialization resource retirement failed');
      }).catch(failure => { retirement = null; throw failure; });
      return retirement;
    };
    try { await retireResources(); }
    catch {
      // No runtime was returned: transfer ownership on the original error when possible.
      try {
        Object.defineProperty(error, 'retireResources', { value: retireResources, configurable: true });
      } catch {
        error = new Error(error?.message ?? String(error), { cause: error });
        Object.defineProperty(error, 'retireResources', { value: retireResources, configurable: true });
      }
    }
    throw error;
  }
}
