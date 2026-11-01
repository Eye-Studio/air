import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const output = process.argv[2];
if (!output || process.argv.length !== 3) throw Error('Expected fixture output directory');
const { ray, manifest } = await loadRayTransport('specular');
const passes = [], comparison = [];
for (const enabled of [true, false]) {
  const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    lineLighting: false, cloudTransport: false, reliefDirectionalBounds: true,
    solarParentDirectionalBounds: true, reliefSourceCapability: 'single-point-v3', characterRayGeometry: enabled };
  const graph = manifest.buildSpecularTransportWGSL(ray, params);
  for (const stage of ['specular-expand.wgsl', 'specular-solar-lighting.wgsl']) {
    const code = graph.files[stage];
    const entryPoint = graph.manifest.entryPoint;
    if (typeof code !== 'string' || typeof entryPoint !== 'string') throw Error('Complete stage metadata drift');
    passes.push({ id: (enabled ? 'reference-' : 'no-ray-character-') + stage, code, entryPoint });
    comparison.push({ id: passes.at(-1).id, params, bytes: Buffer.byteLength(code),
      hasLinearCharacter: code.includes('fn traceCharacter('), hasRealShadowBvh: code.includes('fn characterBvhQuery('),
      sha256: createHash('sha256').update(code).digest('hex') });
  }
}
if (passes.length !== 4) throw Error('Expected two exact stage pairs');
await mkdir(resolve(output), { recursive: true });
await writeFile(join(output, 'fixture.json'), JSON.stringify({ passes }));
await writeFile(join(output, 'sources.json'), JSON.stringify(comparison, null, 2));
console.log(JSON.stringify(comparison.map(({ params, sha256, ...metadata }) => metadata)));
