import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildAerialQuadFixture() {
  const { ray, manifest, builder, window } = await loadRayTransport('direct');
  const params = { maxSpheres: 1, worldGeometry: true, primaryWater: false,
    globalRelief: false, cloudTransport: false, lineLighting: false };
  const baseline = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
  const full = manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, pruneStageFunctions: false });
  const candidate = window.EngineWgslModuleSelector.selectStageModuleSource(
    window.EngineAerialQuad.extend(full), 'atmosphereMain');
  const reads = code => {
    const bodies = [...code.matchAll(/\bfn\s+(\w+)\s*\(/g)]
      .map(match => builder.functionRange(code, match[1]).text).join('\n');
    return [...code.matchAll(/@group\(0\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:/g)]
      .filter(match => new RegExp(`\\b${match[2]}\\b`).test(bodies)).map(match => Number(match[1]));
  };
  const bindings = reads(baseline);
  if (JSON.stringify(bindings) !== JSON.stringify(reads(candidate))
    || bindings.some(binding => ![0, 16, 17].includes(binding))) throw Error('Unexpected fixture input resources');
  return { baseline, candidate, bindings,
    scope: 'Actual production atmospheric modules; disabled terrain/water packets and synthetic primary geometry. Not full-game quality or FPS.' };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh output path required');
  writeFileSync(process.argv[2], JSON.stringify(await buildAerialQuadFixture()), { flag: 'wx' });
}
