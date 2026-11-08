import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {buildEarthHouseSkyFixture, cpuGeometricSkyReference, geometricSkyVisibility} from '../earth-house-sky-fixture.mjs';
import {sampleIndirectDirection} from './stratified-indirect-sampler.mjs';

export async function measureIndirectSamplerVariance({frames = 4096, referenceSamples = 65536} = {}) {
  const fixture = await buildEarthHouseSkyFixture({directionCount: referenceSamples});
  const references = cpuGeometricSkyReference(fixture);
  const receivers = fixture.samples.map((receiver, receiverIndex) => {
    const reference = references[receiverIndex].cosineVisibility;
    const variants = {};
    for (const stratified of [false, true]) {
      let sum = 0, square = 0;
      for (let tick = 0; tick < frames; tick++) {
        let estimate = 0;
        for (let i = 0; i < 4; i++) {
          const local = sampleIndirectDirection([37, 53], tick, i, stratified);
          const direction = fixture.up.map((v, k) => v * local[2] + fixture.east[k] * local[0] + fixture.north[k] * local[1]);
          estimate += Number(geometricSkyVisibility(fixture.geometry, receiver.position, direction)) * 0.25;
        }
        sum += estimate; square += estimate * estimate;
      }
      const mean = sum / frames;
      variants[stratified ? 'stratified' : 'baseline'] = {mean, variance: square / frames - mean * mean,
        bias: mean - reference, meanStandardError: Math.sqrt((square / frames - mean * mean) / frames)};
    }
    return {name: receiver.name, reference, ...variants,
      varianceRatio: variants.stratified.variance / variants.baseline.variance};
  });
  return {scope: 'CPU actual Earth geometry visible-sky fraction only; not radiance, GPU, full-scene noise or FPS acceptance.',
    frames, raysPerFrame: 4, referenceSamples, receivers,
    accepted: receivers.every(r => r.varianceRatio < 1 && Math.abs(r.stratified.bias) < 4 * r.stratified.meanStandardError + 1 / referenceSamples)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await measureIndirectSamplerVariance();
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2), {flag: 'wx'});
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}
