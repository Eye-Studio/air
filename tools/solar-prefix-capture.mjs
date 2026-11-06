// Bounded amortized prefix experiment; original root loop remains unchanged.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { hierarchyReliefCapture, hierarchyEmptyWGSL } from './relief-hierarchy-capture.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const solarPin = 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f';
function once(text, before, after) {
  if (text.split(before).length !== 2) throw Error('Solar prefix source anchor changed');
  return text.replace(before, after);
}
function edit(source, range, name, transform) {
  const fn = range(source, name);
  return source.slice(0, fn.start) + transform(fn.text) + source.slice(fn.end);
}
export function solarPrefixSource(source, range, contract) {
  if (typeof source !== 'string' || createHash('sha256').update(source).digest('hex') !== solarPin) throw Error('Audited Solar prefix source required');
  let out = edit(source, range, 'getSkyColorInternal', fn => once(fn,
    '  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);',
    `  solarPrefixAllowed = true;
  let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);
  solarPrefixAllowed = false;`));
  out = edit(out, range, 'intersectGlobalReliefDistance', fn => {
    let body = once(fn, '  var t = tEnter;', `  var t = tEnter;
  var skippedPrefix = false;
  if (solarPrefixAllowed) {
    let descriptor = u32(globalRelief[15]);
    let frame = globalReliefPointFrameAt(descriptor);
    for (var prefixStep = 0; prefixStep < 8; prefixStep++) {
      let position = ro + rd * t;
      let coordinate = pointHeightCoordinate(frame, position);
      let empty = hierarchyEmptyTrace(descriptor, position, rd, 0.0, frame, coordinate);
      if (!(empty.x > 0.0)) { break; }
      let next = min(t + empty.y / rdLen, tExit);
      if (!(next > t) || !(-empty.z > max(0.05, abs(next) * 1.0e-6))) { break; }
      t = next;
      skippedPrefix = true;
      if (t >= tExit) { break; }
    }
  }`);
    return once(body, '  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);',
      `  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);
  if (skippedPrefix && !(trace.x > max(0.05, abs(t) * 1.0e-6))) {
    t = tEnter;
    trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);
  }
  if (skippedPrefix && t >= tExit && trace.x > max(0.05, abs(t) * 1.0e-6)) { return miss; }`);
  });
  return out + hierarchyEmptyWGSL(contract, { arithmeticMetadata: true })
    + '\nvar<private> solarPrefixAllowed: bool = false;\n';
}
export function solarPrefixCapture(bytes, range) {
  // Own the existing same-generation append-only upload, not its local-step candidate.
  const prepared = hierarchyReliefCapture(bytes, range), size = prepared.bytes.readUInt32LE(8);
  const meta = JSON.parse(prepared.bytes.subarray(16, 16 + size));
  const original = JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8)));
  for (const [i, stage] of meta.manifest.stages.entries()) {
    stage.code = stage.id === 'specularSolarLighting'
      ? solarPrefixSource(original.manifest.stages[i].code, range, prepared.contract)
      : original.manifest.stages[i].code;
  }
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(prepared.bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, prepared.bytes.subarray(16 + size)]);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  const { builder } = await loadRayTransport('specular');
  const output = solarPrefixCapture(readFileSync(process.argv[2]), builder.functionRange);
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(createHash('sha256').update(output).digest('hex'));
}
