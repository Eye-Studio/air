import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  resolveFloorFilmContactEligibility,
  resolveFloorFilmSlotVolumeOwnership,
  FLOOR_FILM_CONTACT_EMIT,
  FLOOR_FILM_CONTACT_REQUIRED_PACKET,
  FLOOR_FILM_CONTACT_PHYSICAL_GATES,
  FLOOR_FILM_CONTACT_RETENTION,
  FLOOR_FILM_CONTACT_STATUS,
  FLOOR_FILM_CONTACT_STATUS_BYTES,
  FLOOR_FILM_PARTICLE_SLOT_PRODUCER,
} from '../engine/water/floor-film-contact-evidence.mjs';
import {
  createLiquidFluidGpu,
  LiquidFluidGpuAbi,
  FLOOR_CONTACT_EVIDENCE_ENABLE,
  FLOOR_CONTACT_EVIDENCE_CLEAR,
  stripFloorContactEvidence,
  assembleFloorContactEvidence,
} from '../rhi/liquid-fluid-gpu.mjs';

const pose = Object.freeze({
  x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1,
});

const contactPath = new URL('../shaders/compute/liquid-glass-contact.wgsl', import.meta.url);
const motionPath = new URL('../shaders/compute/liquid-motion.wgsl', import.meta.url);
const contactSrc = readFileSync(contactPath, 'utf8');
const motionSrc = readFileSync(motionPath, 'utf8');

const USAGE = {
  MAP_READ: 1,
  MAP_WRITE: 2,
  COPY_SRC: 4,
  COPY_DST: 8,
  UNIFORM: 64,
  STORAGE: 128,
};

function makeMockDevice() {
  const buffers = [];
  const layouts = [];
  const modules = [];
  const pipelines = [];
  const bindGroups = [];
  const device = {
    queue: { onSubmittedWorkDone: async () => undefined, writeBuffer() {} },
    createBuffer(desc) {
      const b = { ...desc, destroyed: false, destroy() { this.destroyed = true; } };
      buffers.push(b);
      return b;
    },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createPipelineLayout(desc) { return desc; },
    createShaderModule(desc) { modules.push(desc); return desc; },
    createComputePipeline(desc) {
      const p = { ...desc, entryPoint: desc.compute.entryPoint };
      pipelines.push(p);
      return p;
    },
    createComputePipelineAsync(desc) { return Promise.resolve(device.createComputePipeline(desc)); },
    createBindGroup(desc) { bindGroups.push(desc); return desc; },
  };
  return { device, buffers, layouts, modules, pipelines, bindGroups };
}

/** CPU contract mirror of resolveLiquidWorldContact floorContact emit rules. */
function floorContactEmitCase({ floorEnabled, appliedFloor, resolveOk, statusFail, statusUnresolved }) {
  const floorContact = (floorEnabled && appliedFloor && resolveOk) ? 1 : 0;
  const bits = [floorContact];
  const status = new Uint32Array([statusFail >>> 0, 0, statusUnresolved >>> 0, 0]);
  const generationEligible = floorContact !== 0
    && status[FLOOR_FILM_CONTACT_STATUS.FAIL] === 0
    && status[FLOOR_FILM_CONTACT_STATUS.UNRESOLVED] === 0;
  return { floorContact, bits, status, generationEligible };
}

test('absent committed emit yields empty eligibility (no invent)', () => {
  const out = resolveFloorFilmContactEligibility({});
  assert.equal(out.ok, true);
  assert.equal(out.reason, 'no-committed-floor-contact-emit');
  assert.deepEqual([...out.eligibleTransfers], []);
  assert.equal(out.emit.resolve, FLOOR_FILM_CONTACT_EMIT.resolve);
  assert.ok(FLOOR_FILM_CONTACT_REQUIRED_PACKET.includes('particleFloorContactBits'));
  assert.equal(FLOOR_FILM_CONTACT_STATUS_BYTES, 16);
  assert.equal(FLOOR_FILM_CONTACT_STATUS.FAIL, 0);
  assert.match(FLOOR_FILM_CONTACT_PHYSICAL_GATES.rollback, /commitMotion/);
});

test('proximity, forced p2 and wetting pretenses are refused', () => {
  assert.equal(
    resolveFloorFilmContactEligibility({ proximityEligible: true }).reason,
    'proximity-eligibility-forbidden',
  );
  assert.equal(
    resolveFloorFilmContactEligibility({ clearanceGate: 1e-4 }).reason,
    'proximity-eligibility-forbidden',
  );
  assert.equal(
    resolveFloorFilmContactEligibility({ forcedIndices: [2] }).reason,
    'forced-index-eligibility-forbidden',
  );
  assert.equal(
    resolveFloorFilmContactEligibility({ wettingEligible: true }).reason,
    'wetting-eligibility-forbidden',
  );
});

test('explicit ledger transfers pass through; invalid rows reject', () => {
  const ok = resolveFloorFilmContactEligibility({
    eligibleTransfers: [{ id: 'c0', from: 'coarse' }, { id: 'p1', from: 'cap' }],
    wettingPolicy: Object.freeze({ mode: 'none' }),
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.reason, 'explicit-transfers-passthrough');
  assert.deepEqual([...ok.eligibleTransfers], [
    { id: 'c0', from: 'coarse' },
    { id: 'p1', from: 'cap' },
  ]);
  assert.equal(ok.wettingPolicy.mode, 'none');

  assert.equal(
    resolveFloorFilmContactEligibility({
      eligibleTransfers: [{ id: 'c0', from: 'film' }],
    }).reason,
    'invalid-explicit-transfer',
  );
});

test('claimed committed packet without emit lane is absent, not adapted', () => {
  const status = new Uint32Array(4);
  const out = resolveFloorFilmContactEligibility({
    committedFloorContacts: {
      revision: 1,
      sceneId: 'lab',
      pose,
      step: 7,
      count: 3,
      status,
      // deliberately omit particleFloorContactBits
    },
    ledgerFrame: { revision: 1, sceneId: 'lab', pose, step: 7, count: 3 },
  });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'committed-floor-contact-emit-absent');
  assert.deepEqual([...out.eligibleTransfers], []);
  assert.equal(out.emit.applyFloor, FLOOR_FILM_CONTACT_EMIT.applyFloor);
});

test('forged bits without trusted producer still refuse pairing', () => {
  const status = new Uint32Array(4);
  const out = resolveFloorFilmContactEligibility({
    committedFloorContacts: {
      revision: 1,
      sceneId: 'lab',
      pose,
      step: 1,
      count: 2,
      status,
      particleFloorContactBits: [0, 1],
      trustedProducer: 'forged',
    },
    ledgerFrame: { revision: 1, sceneId: 'lab', pose, step: 1, count: 2 },
    retentionPolicy: {
      decisions: [{
        particleIndex: 1,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: 'coarse',
      }],
    },
  });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'untrusted-floor-contact-producer');
  assert.deepEqual([...out.eligibleTransfers], []);
});

test('failed aggregate status is rolled-back, not film-eligible', () => {
  const status = new Uint32Array([1, 0, 0, 0]);
  const out = resolveFloorFilmContactEligibility({
    committedFloorContacts: {
      revision: 1,
      sceneId: 'lab',
      pose,
      step: 1,
      count: 1,
      status,
      particleFloorContactBits: [1],
      trustedProducer: FLOOR_FILM_CONTACT_EMIT.resolve,
    },
    ledgerFrame: { revision: 1, sceneId: 'lab', pose, step: 1, count: 1 },
    retentionPolicy: {
      decisions: [{
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: 'coarse',
      }],
    },
  });
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'committed-floor-contact-rolled-back');
});

test('contacts alone require retention policy; retain/bounce/in-flight gated', () => {
  const status = new Uint32Array(4);
  const packet = {
    revision: 1,
    sceneId: 'lab',
    pose,
    step: 4,
    count: 3,
    status,
    particleFloorContactBits: [1, 1, 0],
    trustedProducer: FLOOR_FILM_CONTACT_EMIT.resolve,
  };
  const frame = { revision: 1, sceneId: 'lab', pose, step: 4, count: 3 };

  const bare = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
  });
  assert.equal(bare.ok, false);
  assert.equal(bare.reason, 'retention-policy-required');
  assert.deepEqual([...bare.eligibleTransfers], []);

  const retained = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [
        {
          particleIndex: 0,
          disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
          id: 'c0',
          from: 'coarse',
        },
        {
          particleIndex: 1,
          disposition: FLOOR_FILM_CONTACT_RETENTION.BOUNCE,
        },
      ],
    },
  });
  assert.equal(retained.ok, true);
  assert.equal(retained.reason, 'committed-retained-floor-contact');
  assert.deepEqual([...retained.eligibleTransfers], [{ id: 'c0', from: 'coarse' }]);
  assert.equal(retained.retainedCount, 1);

  const bouncedOnly = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [{
        particleIndex: 1,
        disposition: FLOOR_FILM_CONTACT_RETENTION.BOUNCE,
      }],
    },
  });
  assert.equal(bouncedOnly.ok, true);
  assert.deepEqual([...bouncedOnly.eligibleTransfers], []);

  const inFlight = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [{
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.IN_FLIGHT,
        id: 'c0',
        from: 'coarse',
      }],
    },
  });
  assert.equal(inFlight.ok, false);
  assert.equal(inFlight.reason, 'contact-evidence-in-flight');

  const oob = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [{
        particleIndex: 9,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: 'coarse',
      }],
    },
  });
  assert.equal(oob.reason, 'retention-particle-out-of-bounds');

  const retainWithoutBit = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [{
        particleIndex: 2,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c2',
        from: 'coarse',
      }],
    },
  });
  assert.equal(retainWithoutBit.reason, 'retention-without-contact');

  const replay = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    priorContactEvidence: { revision: 1, step: 4 },
    retentionPolicy: {
      decisions: [{
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: 'coarse',
      }],
    },
  });
  assert.equal(replay.reason, 'replayed-contact-evidence');
});

test('shader contracts: floorContact only from apply latch, not clearance manifold', () => {
  assert.match(contactSrc, /floorContact:\s*u32/);
  assert.match(contactSrc, /var<private>\s+glassFloorContactApplied/);
  assert.match(contactSrc, /if \(ok\) \{ glassFloorContactApplied = 1u; \}/);
  assert.match(contactSrc, /glassOkFloor\(projected\.position,\s*projected\.velocity,\s*projected\.work,\s*glassFloorContactApplied\)/);
  assert.doesNotMatch(
    contactSrc.slice(contactSrc.indexOf('fn liquidWorldProjectFinalVelocity')),
    /glassFloorContactApplied\s*=\s*1u/,
  );
  // Canonical raw motion keeps probe ABI 0..7; evidence lives only after assemble.
  assert.doesNotMatch(motionSrc, /@binding\(8\)/);
  assert.doesNotMatch(motionSrc, /floorContactBits/);
  assert.match(motionSrc, /\/\*FLOOR_CONTACT_EVIDENCE_BINDING\*\//);
  const assembled = assembleFloorContactEvidence(motionSrc);
  assert.match(assembled, /@binding\(8\)\s+var<storage,\s*read_write>\s+floorContactBits/);
  assert.match(assembled, /result\.floorContact/);
  assert.match(assembled, /floorContactBits\[i\] = 0u/);
});

test('flight / glass-only / floor / rejected transaction eligibility cases', () => {
  const flight = floorContactEmitCase({
    floorEnabled: true, appliedFloor: false, resolveOk: true, statusFail: 0, statusUnresolved: 0,
  });
  assert.equal(flight.floorContact, 0);
  assert.equal(flight.generationEligible, false);

  const glassOnly = floorContactEmitCase({
    floorEnabled: false, appliedFloor: false, resolveOk: true, statusFail: 0, statusUnresolved: 0,
  });
  assert.equal(glassOnly.floorContact, 0);
  assert.equal(glassOnly.generationEligible, false);

  const floor = floorContactEmitCase({
    floorEnabled: true, appliedFloor: true, resolveOk: true, statusFail: 0, statusUnresolved: 0,
  });
  assert.equal(floor.floorContact, 1);
  assert.equal(floor.generationEligible, true);

  const rejected = floorContactEmitCase({
    floorEnabled: true, appliedFloor: true, resolveOk: true, statusFail: 1, statusUnresolved: 0,
  });
  assert.equal(rejected.floorContact, 1);
  assert.equal(rejected.generationEligible, false);

  const unresolved = floorContactEmitCase({
    floorEnabled: true, appliedFloor: true, resolveOk: true, statusFail: 0, statusUnresolved: 1,
  });
  assert.equal(unresolved.generationEligible, false);

  // Clearance-only / failed resolve never emit.
  assert.equal(floorContactEmitCase({
    floorEnabled: true, appliedFloor: false, resolveOk: true, statusFail: 0, statusUnresolved: 0,
  }).floorContact, 0);
  assert.equal(floorContactEmitCase({
    floorEnabled: true, appliedFloor: true, resolveOk: false, statusFail: 0, statusUnresolved: 0,
  }).floorContact, 0);
});

test('canonical raw ABI is 0..7; assemble injects binding 8; strip restores raw', () => {
  assert.doesNotMatch(motionSrc, /@binding\(8\)/);
  assert.doesNotMatch(stripFloorContactEvidence(motionSrc), /floorContactBits/);
  const assembled = assembleFloorContactEvidence(motionSrc);
  assert.match(assembled, /@binding\(8\)/);
  assert.match(assembled, /floorContactBits/);
  const restored = stripFloorContactEvidence(assembled);
  assert.doesNotMatch(restored, /@binding\(8\)/);
  assert.doesNotMatch(restored, /floorContactBits/);
  assert.match(restored, /\/\*FLOOR_CONTACT_EVIDENCE_BINDING\*\//);
  assert.equal(FLOOR_CONTACT_EVIDENCE_ENABLE, 1);
  assert.equal(FLOOR_CONTACT_EVIDENCE_CLEAR, 2);
  assert.equal(LiquidFluidGpuAbi.BINDINGS.motion.floorContactBits, 8);
  assert.equal(typeof LiquidFluidGpuAbi.assembleFloorContactEvidence, 'function');
  assert.equal(typeof LiquidFluidGpuAbi.stripFloorContactEvidence, 'function');
});

test('default fluid owner has no floor bits buffer; opt-in allocates binding 8', async () => {
  const density = '// density\n';
  const frame = '// frame\n';
  const sources = { contact: contactSrc, motion: motionSrc, density, frame };

  const def = makeMockDevice();
  const defaultGpu = await createLiquidFluidGpu(def.device, sources, {
    capacity: 4, bucketCount: 8, bufferUsage: USAGE,
  });
  assert.equal(defaultGpu.floorContactEvidence, false);
  assert.equal(defaultGpu.floorContactBits, null);
  assert.equal(defaultGpu.particleSlotLifecycle, null);
  const defaultMotion = def.modules.find((m) => m.label === 'liquid-fluid-motion-module');
  assert.ok(defaultMotion);
  assert.doesNotMatch(defaultMotion.code, /@binding\(8\)/);
  assert.equal(def.layouts.find((l) => l.label === 'liquid-fluid-motion-bgl').entries.length, 8);
  await defaultGpu.dispose();

  const opt = makeMockDevice();
  const evidenceGpu = await createLiquidFluidGpu(opt.device, sources, {
    capacity: 4, bucketCount: 8, bufferUsage: USAGE, floorContactEvidence: true,
  });
  assert.equal(evidenceGpu.floorContactEvidence, true);
  assert.ok(evidenceGpu.floorContactBits);
  assert.equal(evidenceGpu.floorContactBits.size, 4 * 4);
  assert.equal(opt.layouts.find((l) => l.label === 'liquid-fluid-motion-floor-evidence-bgl').entries.length, 9);
  const evidenceMotion = opt.modules.find((m) => m.label === 'liquid-fluid-motion-floor-evidence-module');
  assert.match(evidenceMotion.code, /@binding\(8\)/);
  const life = evidenceGpu.particleSlotLifecycle;
  assert.ok(life);
  assert.equal(life.slotIdentity, 'dense-index-0..count-1');
  assert.equal(life.floorFilmDeposit, false);
  assert.equal(life.authoritativeVolumeApi, null);
  assert.equal(life.removalApi, null);
  assert.equal(life.floorContactBitsBinding, 8);
  assert.equal(LiquidFluidGpuAbi.PARTICLE_SLOT_LIFECYCLE.removalApi, null);
  // Evidence-only: no deposit staging/inactive buffers beyond opt-in contact bits.
  assert.equal(
    opt.buffers.filter((b) => String(b.label || '').includes('floor-contact')).length,
    1,
  );
  assert.equal(
    opt.buffers.filter((b) => String(b.label || '').includes('deposit')).length,
    0,
  );
  await evidenceGpu.dispose();
  assert.ok(opt.buffers.every((b) => b.destroyed));
});

test('solver slot→volume ownership unavailable without deposit opt-in; seam reported, no synthetic samples', () => {
  // CPU eligibility adapter still refuses issuance; real deposit lives on fluid owner.
  assert.equal(FLOOR_FILM_PARTICLE_SLOT_PRODUCER.authoritativeVolumeApi, null);
  assert.equal(FLOOR_FILM_PARTICLE_SLOT_PRODUCER.removalApi, null);
  assert.match(FLOOR_FILM_PARTICLE_SLOT_PRODUCER.owner, /liquid-fluid-gpu/);

  const absent = resolveFloorFilmSlotVolumeOwnership({});
  assert.equal(absent.ok, false);
  assert.equal(absent.reason, 'solver-slot-volume-ownership-unavailable');
  assert.equal(absent.ownership, null);
  assert.deepEqual([...absent.eligibleSamples], []);
  assert.equal(absent.producer.removalApi, null);

  const withLife = resolveFloorFilmSlotVolumeOwnership({
    particleSlotLifecycle: {
      revision: 3,
      count: 4,
      capacity: 8,
      slotIdentity: 'dense-index-0..count-1',
      floorContactEvidence: true,
      authoritativeVolumeApi: null,
      removalApi: null,
    },
  });
  assert.equal(withLife.reason, 'solver-slot-volume-ownership-unavailable');
  assert.equal(withLife.lifecycle.count, 4);
  assert.equal(withLife.lifecycle.removalApi, null);

  assert.equal(
    resolveFloorFilmSlotVolumeOwnership({ inventSamples: true }).reason,
    'synthetic-slot-volume-forbidden',
  );
  assert.equal(
    resolveFloorFilmSlotVolumeOwnership({ inferVolumeFromMass: true }).reason,
    'synthetic-slot-volume-forbidden',
  );
  assert.equal(
    resolveFloorFilmSlotVolumeOwnership({ readbackParticles: true }).reason,
    'synthetic-slot-volume-forbidden',
  );

  // Adapter stays fail-closed on forged descriptors; verified deposit APIs are on LiquidFluidGpu.
  const forged = resolveFloorFilmSlotVolumeOwnership({
    particleSlotLifecycle: {
      authoritativeVolumeApi: { kind: 'forged' },
      removalApi: { kind: 'forged' },
    },
  });
  assert.equal(forged.reason, 'solver-slot-volume-ownership-unverified');
  assert.equal(forged.ownership, null);
});

test('retention cannot claim solver-slot volume; optical id/from remain non-volume', () => {
  const status = new Uint32Array(4);
  const packet = {
    revision: 1,
    sceneId: 'lab',
    pose,
    step: 2,
    count: 2,
    status,
    particleFloorContactBits: [1, 1],
    trustedProducer: FLOOR_FILM_CONTACT_EMIT.resolve,
  };
  const frame = { revision: 1, sceneId: 'lab', pose, step: 2, count: 2 };

  const claimed = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [{
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: 'coarse',
        volumeFrom: 'solver-slot',
      }],
    },
  });
  assert.equal(claimed.ok, false);
  assert.equal(claimed.reason, 'solver-slot-volume-ownership-unavailable');
  assert.equal(claimed.producer.removalApi, null);

  assert.equal(
    resolveFloorFilmContactEligibility({ claimSolverSlotVolume: true }).reason,
    'solver-slot-volume-ownership-unavailable',
  );

  const optical = resolveFloorFilmContactEligibility({
    committedFloorContacts: packet,
    ledgerFrame: frame,
    retentionPolicy: {
      decisions: [{
        particleIndex: 0,
        disposition: FLOOR_FILM_CONTACT_RETENTION.RETAIN,
        id: 'c0',
        from: 'coarse',
      }],
    },
  });
  assert.equal(optical.ok, true);
  assert.equal(optical.solverSlotVolumeOwnership, false);
  assert.deepEqual([...optical.eligibleTransfers], [{ id: 'c0', from: 'coarse' }]);
});

const validatorPath = process.env.AIR_WGSL_VALIDATOR
  || (existsSync('D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe')
    ? 'D:/Air-QA-Temp-20261120/archived-rust-target-rocket-world-release/debug/wgsl-validate.exe'
    : (existsSync(fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url)))
      ? fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url))
      : null));

test('optional composed motion WGSL validates through existing Naga; not GPU', {
  skip: validatorPath ? false : 'AIR_WGSL_VALIDATOR / archived wgsl-validate absent',
}, () => {
  const defaultSource = `${contactSrc}\n${stripFloorContactEvidence(motionSrc)}`;
  const defaultResult = spawnSync(validatorPath, [], {
    input: defaultSource, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(defaultResult.status, 0, defaultResult.stdout + defaultResult.stderr);

  const evidenceSource = `${contactSrc}\n${assembleFloorContactEvidence(motionSrc)}`;
  const evidenceResult = spawnSync(validatorPath, [], {
    input: evidenceSource, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(evidenceResult.status, 0, evidenceResult.stdout + evidenceResult.stderr);
});
