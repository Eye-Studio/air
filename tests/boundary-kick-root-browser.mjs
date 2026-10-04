import { boundaryKickReference } from './boundary-kick-fixtures.mjs';

/** Runs the production root publication WGSL, not a JS rollback surrogate. */
export async function runBoundaryKickRootCases(device, energy, kick, fixture, upload, track) {
  const response = await fetch('../shaders/compute/liquid-root.wgsl', { cache: 'no-store' });
  if (!response.ok) throw Error(`root shader HTTP ${response.status}`);
  const module = device.createShaderModule({ code: await response.text() });
  const layout = device.createBindGroupLayout({ entries: Array.from({ length: 8 }, (_, binding) => ({
    binding, visibility: GPUShaderStage.COMPUTE, buffer: {
      type: binding === 0 ? 'uniform' : [2, 3, 4].includes(binding) ? 'read-only-storage' : 'storage',
    },
  })) });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const pipelines = [];
  for (const entryPoint of ['validateRootPublication', 'publishRoot']) {
    pipelines.push(await device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint } }));
  }
  const cases = [];
  for (const name of ['root-two-kicks', 'root-second-failure-third-success', 'root-paused-final']) {
    const bytes = fixture.velocities.byteLength;
    const geometry = upload(fixture.positions, 'frozen force geometry');
    const velocities = upload(fixture.velocities, 'private frozen velocities');
    const forces = upload(fixture.initial, 'published force N');
    const frozen = upload(fixture.frozen, 'frozen force N');
    const offsets = upload(fixture.offsets, 'admitted CSR offsets');
    const neighbors = upload(fixture.neighbors, 'admitted CSR neighbors');
    const energyStatus = upload(new Uint32Array(4), 'substep energy status');
    const root = upload(new Uint32Array(132), 'aggregate root status');
    const workingP = upload(fixture.positions, 'private working positions');
    const committedP = upload(fixture.positions, 'original committed positions');
    const committedV = upload(fixture.velocities, 'original committed velocities');
    const originalVessel = Float32Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12);
    const nextVessel = originalVessel.slice(); nextVessel[11] += .1;
    const workingVessel = upload(nextVessel, 'private vessel clock');
    const committedVessel = upload(originalVessel, 'committed vessel clock');
    const uniform = track(device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true }));
    new Uint32Array(uniform.getMappedRange()).set([fixture.countF, 0, 0, 0]); uniform.unmap();
    const encoder = device.createCommandEncoder();
    const forceStage = energy.encode(encoder, { parameters: fixture.uniform, positions: geometry,
      published: forces, frozen, offsets, neighbors });
    forceStage.uniforms.forEach(track);
    let expected = Float64Array.from(fixture.velocities);
    const dts = name === 'root-paused-final' ? [fixture.dt, 0] : name === 'root-two-kicks'
      ? [fixture.dt, fixture.dt] : [fixture.dt, fixture.dt, fixture.dt];
    for (let step = 0; step < dts.length; step++) {
      encoder.copyBufferToBuffer(forceStage.status, 0, energyStatus, 0, 16);
      if (name === 'root-second-failure-third-success' && step === 1) {
        const invalid = upload(Uint32Array.of(1, fixture.total, fixture.neighbors.length, fixture.total), 'second-substep rejection');
        encoder.copyBufferToBuffer(invalid, 0, energyStatus, 0, 16);
      }
      const result = kick.encode(encoder, { countF: fixture.countF, countB: fixture.countB,
        mass: fixture.mass, dt: dts[step], maxEdges: fixture.neighbors.length, positions: geometry,
        velocities, forces, offsets, status: energyStatus, frameStatus: root });
      result.uniforms.forEach(track);
      encoder.copyBufferToBuffer(result.velocities, 0, velocities, 0, bytes);
      expected = boundaryKickReference(expected, fixture.expected, fixture.countF, fixture.mass, dts[step]);
    }
    const group = device.createBindGroup({ layout, entries: [uniform, root, workingP, velocities,
      workingVessel, committedP, committedV, committedVessel].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    for (const pipeline of pipelines) {
      const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1); pass.end();
    }
    const readback = track(device.createBuffer({ size: bytes * 2 + 64,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
    encoder.copyBufferToBuffer(committedP, 0, readback, 0, bytes);
    encoder.copyBufferToBuffer(committedV, 0, readback, bytes, bytes);
    encoder.copyBufferToBuffer(committedVessel, 0, readback, bytes * 2, 48);
    encoder.copyBufferToBuffer(root, 0, readback, bytes * 2 + 48, 16);
    device.queue.submit([encoder.finish()]); await readback.mapAsync(GPUMapMode.READ);
    let returned;
    try { returned = readback.getMappedRange().slice(0); } finally { readback.unmap(); }
    const p = new Float32Array(returned, 0, fixture.positions.length);
    const v = new Float32Array(returned, bytes, fixture.velocities.length);
    const vessel = new Float32Array(returned, bytes * 2, 12);
    const status = new Uint32Array(returned, bytes * 2 + 48, 4);
    const rejected = name === 'root-second-failure-third-success';
    if ((status[0] !== 0) !== rejected || !p.every((value, i) => Object.is(value, fixture.positions[i])))
      throw Error(`${name}: root positions/status`);
    for (let i = 0; i < v.length; i++) {
      if (rejected || i >= fixture.countF * 4 || i % 4 === 3) {
        if (!Object.is(v[i], fixture.velocities[i])) throw Error(`${name}: rollback/tail ${i}`);
      } else if (Math.abs(v[i] - expected[i]) > 5e-7) throw Error(`${name}: velocity ${i}`);
    }
    const expectedVessel = rejected ? originalVessel : nextVessel;
    if (!vessel.every((value, i) => Object.is(value, expectedVessel[i]))) throw Error(`${name}: vessel/clock`);
    cases.push({ name, accepted: true, root: [...status] });
  }
  return cases;
}
