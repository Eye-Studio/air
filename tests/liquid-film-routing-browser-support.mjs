import { createLiquidFilmRoutingGpu } from '../rhi/liquid-film-routing-gpu.mjs';
import { createGlassFilmRoutingSpec, filmRoutingLayout, routeLiquidFilmReference } from '../engine/water/liquid-film-routing.mjs';

/** Diagnostic reads only. Production must keep partition consumption on GPU. */
export async function createFilmRoutingWitness(device, scene, source) {
  const capacity = scene.count, layout = filmRoutingLayout(capacity), spec = createGlassFilmRoutingSpec(scene);
  const owner = await createLiquidFilmRoutingGpu(device, source, { capacity });
  const allocate = size => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  let published, frozen;
  try { published = allocate(layout.bytes); frozen = allocate(layout.bytes); }
  catch (error) { published?.destroy(); owner.destroy(); throw error; }
  return {
    async sample(simulation) {
      const inputBytes = capacity * 32 + 48, outputOffset = inputBytes + 16;
      const readback = device.createBuffer({ size: outputOffset + layout.bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      let encoded;
      try {
        const encoder = device.createCommandEncoder({ label: 'actual fluid render ownership diagnostic' });
        encoded = owner.encode(encoder, { positions: simulation.positions, velocities: simulation.velocities,
          vessel: simulation.vessel, rootStatus: simulation.status, count: capacity, spec, published, frozen });
        encoder.copyBufferToBuffer(simulation.positions, 0, readback, 0, capacity * 16);
        encoder.copyBufferToBuffer(simulation.velocities, 0, readback, capacity * 16, capacity * 16);
        encoder.copyBufferToBuffer(simulation.vessel, 0, readback, capacity * 32, 48);
        encoder.copyBufferToBuffer(encoded.status, 0, readback, inputBytes, 16);
        encoder.copyBufferToBuffer(published, 0, readback, outputOffset, layout.bytes);
        device.queue.submit([encoder.finish()]); await readback.mapAsync(GPUMapMode.READ);
        const bytes = readback.getMappedRange().slice(0); readback.unmap();
        const positions = new Float32Array(bytes, 0, capacity * 4);
        const velocities = new Float32Array(bytes, capacity * 16, capacity * 4);
        const pose = new Float32Array(bytes, capacity * 32, 12);
        const status = new Uint32Array(bytes, inputBytes, 4);
        const actual = new Uint32Array(bytes, outputOffset, layout.words);
        const expected = routeLiquidFilmReference(positions, velocities, pose, spec, capacity);
        if (status[0] || status[1] !== capacity || status[2] !== expected.filmCount || status[3] !== expected.bulkCount)
          throw Error(`actual film routing rejected/mismatched: ${status}`);
        if (!actual.every((word, index) => word === expected.words[index])) throw Error('actual film routing ownership/record mismatch');
        return { status: [...status], bulkCount: expected.bulkCount, filmCount: expected.filmCount,
          assignedVolumeM3: expected.volumeM3, filmVolumeM3: expected.filmVolumeM3,
          bitwiseOracle: true, scope: 'actual GPU particle partition, not rendered film or full-pour acceptance' };
      } finally {
        await device.queue.onSubmittedWorkDone(); encoded?.uniforms.forEach(buffer => buffer.destroy()); readback.destroy();
      }
    },
    destroy() { owner.destroy(); published.destroy(); frozen.destroy(); },
  };
}
