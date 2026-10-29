import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildAerialFieldFixture() {
  const { ray, manifest, builder, window } = await loadRayTransport('direct');
  const params = { maxSpheres: 1, worldGeometry: true, primaryWater: false,
    globalRelief: false, cloudTransport: false, lineLighting: false };
  const full = manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, pruneStageFunctions: false });
  const graph = window.EngineAerialField.build(full);
  const select = window.EngineWgslModuleSelector.selectStageModuleSource;
  const result = { baseline: select(full, 'atmosphereMain'), producer: select(graph.producer, 'aerialFieldMain'),
    resolve: select(graph.resolve, 'atmosphereMain') };
  const bindings = code => {
    const bodies = [...code.matchAll(/\bfn\s+(\w+)\s*\(/g)]
      .map(match => builder.functionRange(code, match[1]).text).join('\n');
    return [...code.matchAll(/@group\(0\)\s*@binding\((\d+)\)\s*var(?:<[^>]+>)?\s+(\w+)\s*:/g)]
      .filter(match => new RegExp(`\\b${match[2]}\\b`).test(bodies)).map(match => Number(match[1]));
  };
  result.bindings = [...new Set(Object.values(result).flatMap(bindings))].sort((a, b) => a - b);
  if (result.bindings.some(binding => ![0, 16, 17].includes(binding))) throw Error('Unexpected aerial field fixture input');
  result.scope = 'Actual production modules and resource owner; disabled terrain/water packets, synthetic primary geometry. Not full-game quality or FPS.';
  return result;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh output path required');
  writeFileSync(process.argv[2], JSON.stringify(await buildAerialFieldFixture()), { flag: 'wx' });
}
