import { prepareBoundaryEnergyGpuCsr } from '../engine/water/boundary-energy-gpu-csr.mjs';
import { createLiquidBoundaryEnergyGpu } from './liquid-boundary-energy-gpu.mjs';
import { createLiquidBoundaryKickGpu, packBoundaryKickParameters } from './liquid-boundary-kick-gpu.mjs';
import { createLiquidBoundaryNeighborsGpu } from './liquid-boundary-neighbors-gpu.mjs';
import { createLiquidBoundaryPoseGpu } from './liquid-boundary-pose-gpu.mjs';
import { createLiquidRigidReactionGpu } from './liquid-rigid-reaction-gpu.mjs';
import { validateBoundaryCountSnapshot } from './liquid-boundary-count-gpu.mjs';
import { createLiquidImplicitFloorGpu } from './liquid-implicit-floor-gpu.mjs';
import { packImplicitFloorParameters, IMPLICIT_FLOOR_SLOTS,
  IMPLICIT_FLOOR_MAX_REAL, IMPLICIT_FLOOR_MAX_FLUID } from '../engine/water/implicit-floor-parameters.mjs';

const USAGE = Object.freeze({ COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 });
const EMPTY = new Float32Array(0);
const quietDestroy = b => { try { b?.destroy(); } catch { /* partial cleanup */ } };

function nextPow2(n) {
  return 2 ** Math.ceil(Math.log2(Math.max(1, n)));
}

function checkStorage(buffer, min, max, multiple, usage, name, copySrc = false) {
  if (!buffer || !Number.isInteger(buffer.size) || buffer.size < min || buffer.size > max
    || buffer.size % multiple || !(buffer.usage & usage.STORAGE)
    || (copySrc && !(buffer.usage & usage.COPY_SRC)))
    throw new RangeError(`boundary capillary ${name} buffer`);
}

/**
 * Compose GPU neighbor CSR -> indexed force N -> mass kick.
 * Caller discards the encoder if encode throws; this owner never submits or reads back.
 * Boundary samples are externally authored in the same local frame and frozen pose.
 */
export async function createLiquidBoundaryCapillaryGpu(device, sources = {}, options = {}) {
  const fluidCapacity = options.fluidCapacity;
  const boundaryCapacity = options.boundaryCapacity;
  if (!Number.isInteger(fluidCapacity) || fluidCapacity < 1)
    throw new RangeError('boundary capillary fluidCapacity');
  if (!Number.isInteger(boundaryCapacity) || boundaryCapacity < 0)
    throw new RangeError('boundary capillary boundaryCapacity');
  const combined = fluidCapacity + boundaryCapacity;
  if (combined > 65536) throw new RangeError('boundary capillary combined capacity');
  const maxEdges = options.maxEdges ?? 8_000_000;
  const maxVisits = options.maxVisits ?? 2_000_000;
  const poseFromVessel = options.poseFromVessel ?? false;
  if (typeof poseFromVessel !== 'boolean') throw new TypeError('boundary poseFromVessel must be boolean');
  const weightedVolumes = options.weightedVolumes ?? false;
  if (typeof weightedVolumes !== 'boolean') throw new TypeError('boundary weightedVolumes must be boolean');
  const rigidReaction = options.rigidReaction ?? false;
  const dynamicCounts = options.dynamicCounts ?? false;
  const implicitFloor = options.implicitFloor;
  const implicit = implicitFloor !== undefined;
  if (implicit && (!implicitFloor || typeof implicitFloor !== 'object' || Array.isArray(implicitFloor)))
    throw TypeError('boundary implicitFloor configuration');
  if (implicit && (dynamicCounts || !weightedVolumes))
    throw RangeError('implicit floor requires fixed counts and weighted volumes');
  if (implicit && (combined > IMPLICIT_FLOOR_MAX_REAL || fluidCapacity > IMPLICIT_FLOOR_MAX_FLUID))
    throw RangeError('implicit floor real capacity');
  if (typeof dynamicCounts !== 'boolean') throw TypeError('boundary dynamicCounts must be boolean');
  if (typeof rigidReaction !== 'boolean') throw new TypeError('boundary rigidReaction must be boolean');
  if (rigidReaction && (!poseFromVessel || !weightedVolumes))
    throw new RangeError('rigid reaction requires posed volume-weighted boundaries');
  if ((!implicit && (typeof sources.boundaryNeighbors !== 'string' || !sources.boundaryNeighbors.trim()))
    || typeof sources.boundaryEnergy !== 'string' || !sources.boundaryEnergy.trim()
    || typeof sources.boundaryKick !== 'string' || !sources.boundaryKick.trim())
    throw new TypeError('boundary capillary WGSL sources required');
  const physical = {
    spacing: options.spacing, epsilon: options.epsilon ?? 0.05,
    gammaFV: options.gammaFV, gammaFB: options.gammaFB,
    gammaBV: options.gammaBV, gammaBF: options.gammaBF,
  };
  if (implicit) {
    physical.floorY = implicitFloor.floorY;
    physical.anchorXZ = Object.freeze([...(implicitFloor.anchorXZ ?? [0, 0])]);
    packImplicitFloorParameters({ ...physical, countF: 0, countB: 0, capacity: combined });
  }
  Object.freeze(physical);
  // Empty staging validates physical scalars only; encode never readbacks particles.
  const staged = prepareBoundaryEnergyGpuCsr(EMPTY, EMPTY, physical, { maxEdges, maxVisits });
  const energyTemplate = staged.uniform;
  const kernelSupport = staged.kernelSupport;
  const sortCapacity = implicit ? combined : nextPow2(combined);
  const kickWorkBudget = implicit ? sortCapacity * IMPLICIT_FLOOR_SLOTS : maxEdges;
  const usage = options.bufferUsage ?? globalThis.GPUBufferUsage ?? USAGE;
  const compute = options.shaderStageCompute;
  const childOptions = {
    bufferUsage: usage,
    ...(compute !== undefined ? { shaderStageCompute: compute } : {}),
  };
  const storage = usage.STORAGE | usage.COPY_SRC | usage.COPY_DST;
  const particleBytes = sortCapacity * 16;
  const owned = [];
  let neighborsGpu, energyGpu, kickGpu, poseGpu, reactionGpu;
  const released = new Set();
  const release = () => {
    const errors = [];
    for (const resource of [...owned, neighborsGpu, energyGpu, kickGpu, poseGpu, reactionGpu]) {
      if (!resource || released.has(resource)) continue;
      try { resource.destroy(); released.add(resource); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'boundary capillary resource retirement');
  };
  try {
    if (!implicit) neighborsGpu = await createLiquidBoundaryNeighborsGpu(device, sources.boundaryNeighbors, {
      sortCapacity, maxEdges, maxVisits, kernelSupport, ...childOptions,
    });
    energyGpu = implicit ? await createLiquidImplicitFloorGpu(device, sources, {
      capacity: sortCapacity, ...childOptions,
    }) : await createLiquidBoundaryEnergyGpu(device, sources.boundaryEnergy, {
      capacity: sortCapacity, weightedVolumes, dynamicCounts, ...childOptions,
    });
    kickGpu = await createLiquidBoundaryKickGpu(device, sources.boundaryKick, {
      capacity: sortCapacity, dynamicCounts, implicitFloorProof: implicit, ...childOptions,
    });
    if (poseFromVessel) poseGpu = await createLiquidBoundaryPoseGpu(device,
      { contact: sources.contact, pose: sources.boundaryPose },
      { capacity: Math.max(1, boundaryCapacity), dynamicCounts, ...childOptions });
    if (rigidReaction) reactionGpu = await createLiquidRigidReactionGpu(device, sources.rigidReaction,
      { capacity: Math.max(1, boundaryCapacity), dynamicCounts, ...childOptions });
    const allocate = (label) => {
      const b = device.createBuffer({ label, size: particleBytes, usage: storage });
      owned.push(b);
      return b;
    };
    const combinedPositions = allocate('boundary capillary combined positions');
    const combinedVelocities = allocate('boundary capillary combined velocities');
    const published = allocate('boundary capillary published force N');
    const frozen = allocate('boundary capillary frozen force N');
    let combinedVolumes, fluidVolumes;
    if (weightedVolumes) {
      combinedVolumes = device.createBuffer({ label: 'boundary combined volumes', size: sortCapacity * 4, usage: storage });
      owned.push(combinedVolumes);
      fluidVolumes = device.createBuffer({ label: 'boundary rest fluid volumes', size: fluidCapacity * 4,
        usage: usage.COPY_SRC, mappedAtCreation: true });
      owned.push(fluidVolumes);
      const s = Math.fround(physical.spacing), v = Math.fround(Math.fround(s * s) * s);
      if (!Number.isFinite(v) || v < 2 ** -126) throw new RangeError('boundary normal rest volume');
      new Float32Array(fluidVolumes.getMappedRange()).fill(v);
      fluidVolumes.unmap();
    }
    let dead = false;
    return Object.freeze({
      fluidCapacity,
      boundaryCapacity,
      capacity: sortCapacity,
      get reactionFeedback() { if (dead) throw Error('boundary capillary destroyed'); return reactionGpu?.feedback ?? null; },
      beginReactionFrame(encoder) { if (dead) throw Error('boundary capillary destroyed'); return reactionGpu?.beginFrame(encoder) ?? { uniforms: [] }; },
      validateReaction(encoder, frameStatus) { if (dead) throw Error('boundary capillary destroyed'); return reactionGpu?.encodeValidate(encoder, { frameStatus }) ?? { uniforms: [] }; },
      publishReaction(encoder, frameStatus, frameId) { if (dead) throw Error('boundary capillary destroyed'); return reactionGpu?.encodePublish(encoder, { frameStatus, frameId }) ?? { uniforms: [] }; },
      get status() { if (dead) throw Error('boundary capillary destroyed'); return energyGpu.status; },
      get forces() { if (dead) throw Error('boundary capillary destroyed'); return published; },
      get velocities() {
        if (dead) throw Error('boundary capillary destroyed');
        return kickGpu.velocities;
      },
      encode(encoder, {
        positions, velocities, count, dt, mass, frameStatus, boundary, vessel,
      } = {}) {
        if (dead) throw Error('boundary capillary destroyed');
        if (!encoder || typeof encoder.copyBufferToBuffer !== 'function'
          || typeof encoder.beginComputePass !== 'function')
          throw new TypeError('boundary capillary encoder');
        const countF = count, countB = boundary?.count;
        if (!Number.isInteger(countF) || countF < 0 || countF > fluidCapacity)
          throw new RangeError('boundary capillary countF');
        if (!Number.isInteger(countB) || countB < 0 || countB > boundaryCapacity)
          throw new RangeError('boundary capillary countB');
        const n = countF + countB;
        packBoundaryKickParameters(countF, countB, sortCapacity, dt, mass, kickWorkBudget);
        const parameters = energyTemplate.slice();
        parameters.set([countF, countB, maxEdges, 0]);
        const fluidBytes = fluidCapacity * 16;
        const boundaryBytes = Math.max(16, countB * 16);
        checkStorage(positions, fluidBytes, fluidBytes, 16, usage, 'fluid positions', true);
        checkStorage(velocities, fluidBytes, fluidBytes, 16, usage, 'fluid velocities', true);
        checkStorage(frameStatus, 16, Infinity, 16, usage, 'frameStatus');
        if (countB > 0 || boundaryCapacity > 0 || poseFromVessel)
          checkStorage(boundary.positions, boundaryBytes, Math.max(16, boundaryCapacity * 16), 16, usage, 'boundary positions', !poseFromVessel);
        if (poseFromVessel) {
          if (!Number.isInteger(boundary.bodyCount) || boundary.bodyCount < 0 || boundary.bodyCount > countB)
            throw new RangeError('boundary bodyCount');
          checkStorage(vessel, 48, 48, 16, usage, 'vessel');
        } else if (boundary?.bodyCount != null) {
          throw new RangeError('body-local samples require poseFromVessel');
        }
        if (weightedVolumes) checkStorage(boundary.volumes, Math.max(4, countB * 4),
          Math.max(4, boundaryCapacity * 4), 4, usage, 'solid volumes', true);
        else if (boundary?.volumes != null) throw new RangeError('boundary volumes require weightedVolumes');
        const peers = [positions, velocities, frameStatus, combinedPositions, combinedVelocities,
          published, frozen, kickGpu.velocities, energyGpu.status];
        if (neighborsGpu) peers.push(neighborsGpu.status);
        if (boundary?.positions) peers.push(boundary.positions);
        if (poseFromVessel) peers.push(vessel);
        if (weightedVolumes) peers.push(boundary.volumes, combinedVolumes, fluidVolumes);
        if (reactionGpu) peers.push(reactionGpu.feedback);
        const countSnapshot = boundary?.countSnapshot;
        if (dynamicCounts !== (countSnapshot != null)) throw RangeError('boundary dynamic count mode');
        if (dynamicCounts) {
          if (countSnapshot.countF !== countF || countSnapshot.boundaryCapacity !== countB)
            throw RangeError('boundary count snapshot epoch/count limits');
          if (poseFromVessel && countSnapshot.staticB !== boundary.bodyCount)
            throw RangeError('boundary count snapshot glass prefix mismatch');
          peers.push(validateBoundaryCountSnapshot(countSnapshot, usage, peers));
        }
        if (new Set(peers).size !== peers.length)
          throw new RangeError('boundary capillary aliased buffers');

        const uniforms = [];
        try {
          let solidPositions = boundary?.positions;
          if (poseGpu) {
            const posed = poseGpu.encode(encoder, { positions: solidPositions,
              vessel, frameStatus, count: countB, bodyCount: boundary.bodyCount,
              ...(dynamicCounts ? { countSnapshot } : {}) });
            uniforms.push(...posed.uniforms);
            solidPositions = posed.positions;
          }
          encoder.copyBufferToBuffer(published, 0, frozen, 0, particleBytes);
          if (countF > 0)
            encoder.copyBufferToBuffer(positions, 0, combinedPositions, 0, countF * 16);
          if (countB > 0)
            encoder.copyBufferToBuffer(solidPositions, 0, combinedPositions, countF * 16, countB * 16);
          if (weightedVolumes) {
            if (countF > 0) encoder.copyBufferToBuffer(fluidVolumes, 0, combinedVolumes, 0, countF * 4);
            if (countB > 0) encoder.copyBufferToBuffer(boundary.volumes, 0, combinedVolumes, countF * 4, countB * 4);
          }
          const velocityBytes = countF === fluidCapacity ? fluidBytes : countF * 16;
          if (velocityBytes > 0)
            encoder.copyBufferToBuffer(velocities, 0, combinedVelocities, 0, velocityBytes);
          const graph = neighborsGpu?.encode(encoder, { positions: combinedPositions, count: n,
            ...(dynamicCounts ? { countSnapshot } : {}) });
          if (graph) uniforms.push(...graph.uniforms);
          const energyOut = implicit ? energyGpu.encode(encoder, {
            physical, countF, countB, positions: combinedPositions,
            volumes: combinedVolumes, published, frozen,
          }) : energyGpu.encode(encoder, {
            parameters, positions: combinedPositions, published, frozen,
            offsets: graph.offsets, neighbors: graph.neighbors,
            ...(weightedVolumes ? { volumes: combinedVolumes } : {}),
            ...(dynamicCounts ? { countSnapshot } : {}),
          });
          uniforms.push(...energyOut.uniforms);
          if (reactionGpu) {
            const reaction = reactionGpu.encodeAccumulate(encoder, {
              positions: solidPositions, forces: published, vessel, countF, countB,
              bodyCount: boundary.bodyCount, dt, energyStatus: energyOut.status, frameStatus,
              ...(dynamicCounts ? { countSnapshot } : {}),
            });
            uniforms.push(...reaction.uniforms);
          }
          const kickOut = kickGpu.encode(encoder, {
            countF, countB, dt, mass, maxEdges: kickWorkBudget,
            positions: combinedPositions, velocities: combinedVelocities,
            forces: published, status: energyOut.status, frameStatus,
            ...(!implicit ? { offsets: graph.offsets } : {}),
            ...(dynamicCounts ? { countSnapshot } : {}),
          });
          uniforms.push(...kickOut.uniforms);
          return Object.freeze({
            uniforms: Object.freeze(uniforms),
            velocities: kickOut.velocities,
            forces: published,
            status: energyOut.status,
            neighborStatus: graph?.status ?? null,
            countF,
            countB,
          });
        } catch (error) {
          uniforms.forEach(quietDestroy);
          throw error;
        }
      },
      destroy() {
        dead = true;
        release();
      },
    });
  } catch (error) {
    const inheritedRetirement = typeof error?.retireResources === 'function'
      ? error.retireResources.bind(error) : null;
    const retireResources = () => {
      const errors = [];
      try { release(); } catch (failure) { errors.push(failure); }
      try { inheritedRetirement?.(); } catch (failure) { errors.push(failure); }
      if (errors.length) throw new AggregateError(errors, 'boundary capillary initialization retirement');
    };
    try { retireResources(); } catch {
      try { Object.defineProperty(error, 'retireResources', { value: retireResources, configurable: true }); }
      catch {
        error = new Error(error?.message ?? String(error), { cause: error });
        Object.defineProperty(error, 'retireResources', { value: retireResources, configurable: true });
      }
    }
    throw error;
  }
}
