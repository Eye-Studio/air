// Exact dead-normal elimination candidate; no new geometry or float certificate.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { assertAuditedSingleRayExpand } from './specular-relief-queue.mjs';
import { transformDryExpandCapture } from './dry-specular-capture.mjs';

export function visibleReliefNormalExpand(source, range) {
  assertAuditedSingleRayExpand(source);
  const body = range(source, 'intersectGravityBodyHit');
  const before = `    let relief = intersectGlobalRelief(ro, rd, 0.01, 1.0e12);
    if (relief.x > 0.01 && !gravityBodySphereRootMasked(ro, rd, relief.x)) {
      sphereT = relief.x;
      globalNormal = relief.yzw;
    }`;
  const after = `    let reliefT = intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12);
    if (reliefT > 0.01 && !gravityBodySphereRootMasked(ro, rd, reliefT)) {
      sphereT = reliefT;
      globalNormal = globalReliefNormal(ro + rd * reliefT);
    }`;
  if (body.text.split(before).length !== 2) throw Error('Masked normal boundary changed');
  return source.slice(0, body.start) + body.text.replace(before, after) + source.slice(body.end);
}

export function visibleReliefNormalCapture(bytes, range) {
  return transformDryExpandCapture(bytes, source => visibleReliefNormalExpand(source, range));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const loaded = await loadRayTransport('specular');
  writeFileSync(process.argv[3], visibleReliefNormalCapture(readFileSync(process.argv[2]), loaded.builder.functionRange), { flag: 'wx' });
}
