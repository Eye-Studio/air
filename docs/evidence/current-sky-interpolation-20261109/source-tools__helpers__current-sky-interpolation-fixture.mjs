import assert from 'node:assert/strict';
import { buildCurrentEarthSurfaceFixture } from './current-earth-surface-fixture.mjs';
import { cosineHemisphereDirections, geometricSkyVisibility } from '../earth-house-sky-fixture.mjs';
import { diffuseSkyFieldDirection } from '../../shaders/webgpu/diffuse-sky-field.mjs';

export const CURRENT_SKY_LIMITS = Object.freeze({ cosineRelativeL1: .01, roomRelativeL1: .02,
  maxRelative: .05, darkAbsoluteFloor: .01 });

/** Sampled qualification inputs, not admission of the entire 32m volume. */
export async function buildCurrentSkyInterpolationFixture() {
  const scene = await buildCurrentEarthSurfaceFixture(), m = scene.metadata;
  const { up, east, north } = m;
  const near = m.receivers[0], anchor = near.worldPosition.map((v, i) => v + up[i] * 8);
  const anchorLocal = anchor.map((v, i) => v - m.origin[i]);
  const config = new Float32Array(16);
  config.set(anchorLocal); config.set(east, 4); config.set(up, 8); config.set(north, 12);
  const samples = [], cosine = cosineHemisphereDirections(up, east, north, 256);
  const add = (receiver, direction, kind, index, coordinate = null) => {
    const position = receiver ? receiver.position : anchorLocal;
    samples.push({ receiver: receiver?.name ?? 'anchor', position, direction, kind, index, coordinate,
      visible: receiver ? Number(geometricSkyVisibility(scene.geometry, position, direction)) : 1,
      weight: kind === 'cosine' ? 1 / 256 : 0 });
  };
  for (const receiver of m.receivers.slice(0, 3)) {
    for (const [i, d] of cosine.entries()) add(receiver, d.direction, 'cosine', i);
    for (let i = 0; i < 64; i++) {
      // Include fractional azimuth seam and low/horizon rows; never only nodes.
      const coordinate = [i + .5, i % 4 === 0 ? .5 : (i * 7 % 31) + .5];
      add(receiver, diffuseSkyFieldDirection(coordinate, [64, 32], east, up, north), 'fractional', i, coordinate);
    }
  }
  for (let i = 0; i < 64; i++) {
    const coordinate = [i, i % 2 === 0 ? 0 : 31];
    add(null, diffuseSkyFieldDirection(coordinate, [64, 32], east, up, north), 'anchor-node', i, coordinate);
  }
  assert.equal(samples.length, 1024);
  const rays = new Float32Array(samples.length * 8);
  samples.forEach((s, i) => rays.set([...s.position, 1, ...s.direction, 0], i * 8));
  const sunCases = [];
  for (const azimuth of [0, 37]) for (const elevation of [2, 5, 10, 15, 30, 45, 60, 75, 89]) {
    const a = azimuth * Math.PI / 180, e = elevation * Math.PI / 180;
    const direction = up.map((v, i) => v * Math.sin(e)
      + (east[i] * Math.cos(a) + north[i] * Math.sin(a)) * Math.cos(e));
    const frame = scene.frame.slice(); frame.set([...direction, 36], 40);
    sunCases.push({ elevation, azimuth, direction, frame });
  }
  return { scene, config, rays, frames: sunCases.map(s => s.frame),
    metadata: { version: 1, surface: m, geometry: scene.geometry, anchor, anchorLocal,
      tableSize: [64, 32], sampleSize: [32, 32], samples,
      sunCases: sunCases.map(({ frame, ...s }) => s), limits: CURRENT_SKY_LIMITS,
      scope: '18 daylight Sun cases at 3 real ETOPO floor receivers plus anchor nodes. Room masks are authored box/sphere CPU visibility, not actor or terrain visibility. No continuous-domain, twilight, cloud, point-data or performance admission.' } };
}

export function summarizeCurrentSkyInterpolation(metadata, exact, lookup) {
  const count = metadata.samples.length;
  assert.equal(exact.length, metadata.sunCases.length * count * 4);
  assert.equal(lookup.length, exact.length);
  const cases = [];
  for (const [sunIndex, sun] of metadata.sunCases.entries()) {
    const receivers = [];
    for (const name of ['doorway-near', 'interior-deep', 'doorway-outside', 'anchor']) {
      let difference = 0, energy = 0, roomDifference = 0, roomEnergy = 0, maxRelative = 0, cosineCount = 0, exactFallbackCount = 0;
      for (const [i, sample] of metadata.samples.entries()) {
        const offset = (sunIndex * count + i) * 4;
        assert.equal(exact[offset + 3], 1); assert.ok([1, 2].includes(lookup[offset + 3]));
        for (let c = 0; c < 3; c++) assert.ok(Number.isFinite(exact[offset + c]) && exact[offset + c] >= 0
          && Number.isFinite(lookup[offset + c]) && lookup[offset + c] >= 0);
        if (sample.receiver !== name) continue;
        if (lookup[offset + 3] === 2) exactFallbackCount++;
        if (sample.kind === 'cosine') cosineCount++;
        for (let c = 0; c < 3; c++) {
          const a = exact[offset + c], b = lookup[offset + c], delta = Math.abs(a - b);
          maxRelative = Math.max(maxRelative, delta / Math.max(a, metadata.limits.darkAbsoluteFloor));
          if (sample.kind === 'cosine') {
            difference += delta * sample.weight; energy += a * sample.weight;
            roomDifference += delta * sample.weight * sample.visible;
            roomEnergy += a * sample.weight * sample.visible;
          }
        }
      }
      const cosineRelativeL1 = energy > 0 ? difference / energy : difference === 0 ? 0 : Infinity;
      const roomRelativeL1 = roomEnergy > 0 ? roomDifference / roomEnergy : roomDifference === 0 ? 0 : Infinity;
      const lit = cosineCount === 0 || energy > 1e-8 && roomEnergy > 1e-8;
      const fallbackAllowed = name === 'anchor' ? exactFallbackCount <= 32 : exactFallbackCount === 0;
      receivers.push({ name, cosineCount, exactFallbackCount, energy, difference, roomEnergy, roomDifference,
        cosineRelativeL1, roomRelativeL1, maxRelative, lit, fallbackAllowed,
        passed: lit && fallbackAllowed && cosineRelativeL1 <= metadata.limits.cosineRelativeL1 && roomRelativeL1 <= metadata.limits.roomRelativeL1
          && maxRelative <= metadata.limits.maxRelative });
    }
    cases.push({ ...sun, receivers, passed: receivers.every(r => r.passed) });
  }
  return { qualificationPassed: cases.every(c => c.passed), cases };
}

export function unpackCurrentSkyRadiance(bytes) {
  assert.ok(bytes instanceof Uint8Array && bytes.byteLength % 32 === 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const exact = new Float32Array(bytes.byteLength / 8), lookup = new Float32Array(exact.length);
  for (let i = 0; i < exact.length / 4; i++) for (let c = 0; c < 4; c++) {
    exact[i * 4 + c] = view.getFloat32(i * 32 + c * 4, true);
    lookup[i * 4 + c] = view.getFloat32(i * 32 + 16 + c * 4, true);
  }
  return { exact, lookup };
}
