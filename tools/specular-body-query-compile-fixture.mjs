import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function createSpecularBodyQueryCompileFixture() {
  const { manifest, ray } = await loadRayTransport('specular');
  const params = { maxSpheres: 32, primaryWater: false, worldGeometry: true,
    globalRelief: true, cloudTransport: false, reliefSourceCapability: 'single-point-v3',
    reliefDirectionalBounds: true, solarParentDirectionalBounds: true, pointSampleFusion: true };
  const original = manifest.buildSpecularTransportWGSL(ray, params);
  const candidate = manifest.buildSpecularTransportWGSL(ray, { ...params, specularBodyQuery: true });
  const passes = [
    { id: 'originalExpand', code: original.files['specular-expand.wgsl'] },
    { id: 'bodyQuery', code: candidate.files['specular-body-query.wgsl'] },
    { id: 'seededExpand', code: candidate.files['specular-expand.wgsl'] },
  ].map(pass => ({ ...pass, entryPoint: 'specularMain', bytes: Buffer.byteLength(pass.code),
    sha256: createHash('sha256').update(pass.code).digest('hex') }));
  return { schema: 1, params, passes,
    scope: 'Exact production assembly, optional dry body-query fission. Pipeline creation only; no dispatch, image, FPS or cold-cache timing acceptance.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw Error('Expected output path');
  await writeFile(process.argv[2], JSON.stringify(await createSpecularBodyQueryCompileFixture()), { flag: 'wx' });
}
