import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

export async function reflectionDemandMasks() {
  const window = {};
  vm.runInNewContext(await readFile(new URL('../../engine/render/reflection-demand.js', import.meta.url), 'utf8'), { window });
  const policy = window.EngineReflectionDemand;
  return Array.from({ length: 16 }, (_, facts) => {
    const frame = { enableReflections: facts & 1 ? 1 : 0,
      reflectionBlurMethod: facts & 2 ? 1 : 0, renderSolverMode: facts & 4 ? 1 : 0, lineLightCount: 0 };
    return Number(policy.needsGlossy(frame)) | Number(policy.needsIndirect(frame)) << 1
      | Number(policy.needsSpecular(frame, { primaryWater: !!(facts & 8) })) << 2;
  });
}

export async function reflectionDemandRust() {
  return '// Generated from engine/render/reflection-demand.js; do not edit.\n'
    + '// Input bits: reflections, blur, indirect-demand, water. Output: glossy, indirect, specular.\n'
    + `pub const MASKS: [u8; 16] = [${(await reflectionDemandMasks()).join(', ')}];\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const destination = process.argv[2];
  if (!destination) throw Error('Cargo OUT_DIR destination required');
  await writeFile(destination, await reflectionDemandRust());
}
