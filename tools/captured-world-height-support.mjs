// Strict original217 frame owner for numerical QA, not an ordinary scene loader.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { snapshotCapturedRelief } from './captured-height-hierarchies.mjs';
import { createWorldHeightSupport } from './world-height-support.mjs';
import { maskWgslComments } from './global-relief-stepper.mjs';

export function capturedWorldHeightSupport(input) {
  if (!Buffer.isBuffer(input) || typeof SharedArrayBuffer !== 'undefined' && input.buffer instanceof SharedArrayBuffer) {
    throw Error('Owned non-shared capture buffer required');
  }
  const bytes = Buffer.from(input);
  const captureSha256 = createHash('sha256').update(bytes).digest('hex');
  if (captureSha256 !== '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596') throw Error('Original217 spatial frame capture required');
  const owned = snapshotCapturedRelief(bytes), size = bytes.readUInt32LE(8), meta = JSON.parse(bytes.subarray(16, 16 + size));
  const source = meta.manifest.stages.find(s => s.id === 'specularSolarLighting').code;
  const structs = [...maskWgslComments(source).matchAll(/struct\s+FrameUniforms\s*\{([^}]*)\}/g)];
  if (structs.length !== 1) throw Error('Unique actual FrameUniforms required');
  const fields = [...structs[0][1].matchAll(/(\w+)\s*:\s*vec4f\s*,/g)].map(m => m[1]);
  if (structs[0][1].replace(/(\w+)\s*:\s*vec4f\s*,/g, '').trim()) throw Error('Actual uniform layout changed');
  const resource = meta.inputs.find(r => r.id === 'group0:0'), part = resource.parts[0];
  if (resource.descriptor.kind !== 'buffer' || resource.descriptor.offset !== 0 || part.byteLength < fields.length * 16) throw Error('Actual uniform resource extent');
  const raw = bytes.subarray(16 + size + part.offset, 16 + size + part.offset + part.byteLength);
  const vector = name => {
    const index = fields.indexOf(name);
    if (index < 0) throw Error('Actual uniform member missing');
    return Array.from({ length: 4 }, (_, k) => raw.readFloatLE(index * 16 + k * 4));
  };
  const body = vector('bodyCenterRadius'), camera = vector('camPosFov'), character = vector('characterParams');
  const frame = { cameraPosition: camera.slice(0, 3), bodyCenter: body.slice(0, 3), radius: character[1], cameraHeight: body[3] };
  return Object.freeze({ captureSha256, snapshot: owned.snapshot, model: createWorldHeightSupport(owned.snapshot, frame) });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw Error('Usage: SOURCE.airspc');
  const start = Date.now(), { captureSha256, snapshot, model } = capturedWorldHeightSupport(readFileSync(process.argv[2]));
  const p = model.frame.cameraPosition;
  const boxes = [1, 10, 100, 1000].map(size => {
    const result = model.query({ minimum: p.map(v => v - size), maximum: p.map(v => v + size) });
    return { halfExtentMetres: size, surfaceHeight: result.surfaceHeight, field: result.field,
      classification: result.classification, actorWeight: result.supports.actor.weight,
      sourceWork: Object.fromEntries(Object.entries(result.sourceRanges).map(([name, range]) =>
        [name, range && { nodes: range.visitedNodes, samples: range.sampleReads, scope: range.scope }])) };
  });
  console.log(JSON.stringify({ captureSha256, logicalSha256: snapshot.logicalSha256, frame: model.frame,
    frameSha256: model.frameSha256, prepareAndQueryWallMs: Date.now() - start, boxes,
    note: 'Numerical QA only; no GPU/world certificate, rejection, runtime integration or FPS acceptance.' }, null, 2));
}
