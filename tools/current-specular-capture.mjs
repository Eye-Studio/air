// Refresh shader provenance only; retain the historic frame's complete inputs.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { transformDryStageCapture } from './dry-specular-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { REGIONAL_HEIGHT_ORIGINAL, REGIONAL_HEIGHT_SINGLE_CALL } from '../shaders/webgpu/regional-parent-elision.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const capturePin = '9a623739d29811164eef11f66247ac9fedff2314606fd676170162bb5eecc5b4';
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const currentPins = ['8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d',
  'e254839eebad001f414b50633c1218b05ed6084e8e90a360648bd0079cda8328',
  '60bae2d3012c86213fd1b12ae1568c528e053e6a6a41ce910b506dc38cdf26ed',
  '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd',
  'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57'];
export const CURRENT_SPECULAR_PARAMS = Object.freeze({ maxSpheres: 32, worldGeometry: true,
  primaryWater: false, globalRelief: true, reliefSourceCapability: 'single-point-v3',
  reliefDirectionalBounds: true, solarParentDirectionalBounds: true, lineLighting: false,
  cloudTransport: false, pointSampleFusion: true });

export function refreshCurrentSpecularCapture(bytes, graph, selector) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer || sha(bytes) !== capturePin) {
    throw Error('Exact retained regional frame required');
  }
  if (graph?.manifest?.bytesPerPixel !== 384 || graph.manifest.entryPoint !== 'specularMain'
      || JSON.stringify(graph.manifest.stages) !== JSON.stringify(files)
      || JSON.stringify(Object.keys(graph.files ?? {})) !== JSON.stringify(files)
      || typeof selector?.functionRange !== 'function'
      || typeof selector?.maskStageComments !== 'function'
      || files.some((file, i) => typeof graph.files?.[file] !== 'string' || sha(graph.files[file]) !== currentPins[i])) {
    throw Error('Exact current shared five-stage graph required');
  }
  let index = 0;
  return transformDryStageCapture(bytes, (old, id) => {
    const file = files[index++], current = graph.files[file];
    let upgraded = old;
    const names = ['specularExpand', 'specularLighting', 'specularSolarLighting'].includes(id)
      ? ['globalReliefWrapX', ...(id === 'specularSolarLighting' ? ['specularSolarLight'] : [])] : [];
    for (const name of names) {
      const before = selector.functionRange(upgraded, name), after = selector.functionRange(current, name);
      if (!before || !after || upgraded.slice(before.start, before.end) !== before.text) throw Error('Function range drift');
      if (name === 'globalReliefWrapX') {
        const tokens = s => selector.maskStageComments(s).replace(/\s+/g, '');
        if (tokens(before.text) !== tokens(after.text)) throw Error('Wrap arithmetic changed');
      }
      upgraded = upgraded.slice(0, before.start) + after.text + upgraded.slice(before.end);
    }
    if (upgraded !== current) throw Error('Unqualified shader drift outside published wrap/Sky fusion');
    return current;
  });
}

export function currentRegionalDisableControl(bytes, selector) {
  if (!Buffer.isBuffer(bytes) || bytes.buffer instanceof SharedArrayBuffer
      || sha(bytes) !== 'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b') {
    throw Error('Exact refreshed current-source frame required');
  }
  let index = 0;
  return transformDryStageCapture(bytes, (code, id) => {
    if (sha(code) !== currentPins[index++]) throw Error('Current stage source drift');
    if (id !== 'specularExpand') return code;
    const fn = selector.functionRange(code, 'globalReliefPrimaryHeight');
    if (!fn || fn.text !== REGIONAL_HEIGHT_SINGLE_CALL || code.slice(fn.start, fn.end) !== fn.text) {
      throw Error('Qualified regional function required');
    }
    return code.slice(0, fn.start) + REGIONAL_HEIGHT_ORIGINAL + code.slice(fn.end);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const control = process.argv.length === 5 && process.argv[4] === '--regional-control';
  if ((!control && process.argv.length !== 4) || process.argv[2] === process.argv[3]) {
    throw Error('Usage: SOURCE.airspc NEW.airspc [--regional-control]');
  }
  const { manifest, ray, window } = await loadRayTransport('specular');
  const graph = manifest.buildSpecularTransportWGSL(ray, CURRENT_SPECULAR_PARAMS);
  const input = readFileSync(process.argv[2]);
  const output = control ? currentRegionalDisableControl(input, window.EngineWgslModuleSelector)
    : refreshCurrentSpecularCapture(input, graph, window.EngineWgslModuleSelector);
  writeFileSync(process.argv[3], output, { flag: 'wx' }); console.log(sha(output));
}
