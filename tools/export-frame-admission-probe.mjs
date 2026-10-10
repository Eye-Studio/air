import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { WATER_FRAME_ADMISSION_WGSL } from '../engine/water/frame-admission.mjs';
import { FRAME_BUFFER_ADMISSION_WGSL } from '../engine/render/frame-buffer-admission-source.mjs';

const output = resolve(process.argv[2] ?? `.air-agents/frame-admission-${Date.now()}`);
mkdirSync(dirname(output), { recursive: true });
mkdirSync(output);
const shaders = [];
for (const [name, code] of Object.entries({ ...WATER_FRAME_ADMISSION_WGSL, bufferReduce: FRAME_BUFFER_ADMISSION_WGSL })) {
  const file = `water-frame-admission-${name}.wgsl`;
  writeFileSync(join(output, file), code);
  shaders.push({ file, entryPoint: `${name}Main`, sha256: createHash('sha256').update(code).digest('hex') });
}
writeFileSync(join(output, 'sources.json'), JSON.stringify({ shaders, acceptance: 'generated only; not GPU execution' }, null, 2));
console.log(JSON.stringify({ output, shaderCount: shaders.length }));
