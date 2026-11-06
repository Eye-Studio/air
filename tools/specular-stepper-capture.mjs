// Explicit correctness experiment, not a game shader or resource publication.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createGlobalReliefStepper, redirectGlobalReliefStepperCalls } from './global-relief-stepper.mjs';

export function steppedSpecularCapture(bytes, range, { omitRoot = false } = {}) {
  if (typeof omitRoot !== 'boolean') throw Error('Explicit boolean root omission required');
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.subarray(0, 8).toString() !== 'AIRSPC01') throw Error('Capture framing');
  const size = bytes.readUInt32LE(8), payload = bytes.readUInt32LE(12);
  if (size > 16 * 1024 * 1024 || bytes.length !== 16 + size + payload) throw Error('Capture extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + size));
  if (meta.schemaVersion !== 1 || meta.kind !== 'single-frame-specular-capture'
      || meta.transport?.plan?.recordStride !== 384 || meta.transport.passGrouping !== 'grouped'
      || !Array.isArray(meta.manifest?.stages) || meta.manifest.stages.length !== 5
      || !Array.isArray(meta.validationErrors) || meta.validationErrors.length) throw Error('Valid dry Specular capture required');
  const changed = [];
  for (const stage of meta.manifest.stages) {
    if (typeof stage.code !== 'string') throw Error('Stage code required');
    if (!stage.code.includes('fn intersectGlobalReliefDistance(')) continue;
    const original = stage.code;
    let helpers = createGlobalReliefStepper(original, range).slice(original.length);
    if (omitRoot) {
      const driver = range(helpers, 'intersectGlobalReliefStepped');
      helpers = helpers.slice(0, driver.start) + driver.text.slice(0, driver.text.indexOf('{') + 1)
        + '\n return -1.0;\n}' + helpers.slice(driver.end);
    }
    stage.code = redirectGlobalReliefStepperCalls(original, range) + helpers;
    changed.push(stage.id);
  }
  if (!changed.includes('specularExpand') || !changed.includes('specularSolarLighting')) throw Error('Actual body and solar root callers required');
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + size)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (![4, 5].includes(process.argv.length) || process.argv[2] === process.argv[3]
      || process.argv.length === 5 && process.argv[4] !== '--omit-root') throw Error('Usage: SOURCE.airspc NEW.airspc [--omit-root]');
  const loaded = await loadRayTransport('specular');
  writeFileSync(process.argv[3], steppedSpecularCapture(readFileSync(process.argv[2]), loaded.builder.functionRange,
    { omitRoot: process.argv[4] === '--omit-root' }), { flag: 'wx' });
}
