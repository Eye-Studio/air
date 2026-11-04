import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

// Match the dry single-source Earth bank without any research shader transforms.
export const earthSpecularParameters = Object.freeze({
  maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  lineLighting: false, cloudTransport: false, reliefSourceCapability: 'single-point-v3',
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true, pointSampleFusion: true,
});

export async function inspectSpecularResources(validator) {
  if (!validator) throw Error('Set AIR_WGSL_VALIDATE to the built wgsl-validate host');
  const loaded = await loadRayTransport('specular');
  const graph = loaded.manifest.buildSpecularTransportWGSL(loaded.ray, earthSpecularParameters);
  const modules = [];
  for (const [file, source] of Object.entries(graph.files).filter(([file]) => file.endsWith('.wgsl'))) {
    const result = spawnSync(validator, ['--reflect'], {
      input: source, encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
      throw Error(`${file}: ${result.error?.message || result.stderr || result.status}`);
    }
    const reflection = JSON.parse(result.stdout);
    if (reflection.schemaVersion !== 1 || !Array.isArray(reflection.entryPoints)) {
      throw Error(`${file}: incompatible reflection host`);
    }
    modules.push({ file, sourceBytes: Buffer.byteLength(source),
      sourceSha256: createHash('sha256').update(source).digest('hex'), ...reflection });
  }
  if (modules.length !== 5) throw Error(`Expected five Specular stages, got ${modules.length}`);
  return { schemaVersion: 1, kind: 'specular-static-resource-closure',
    runtimeCapture: false, gpuExecuted: false, usageSemantics: 'Naga 24 GlobalUse flags',
    parameters: earthSpecularParameters, modules };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await inspectSpecularResources(process.env.AIR_WGSL_VALIDATE), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
