import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function inspectSpecularCapture(bytes, { semantic = false } = {}) {
  const capture = decodeSpecularCapture(bytes);
  const semanticAdmission = semantic ? validateSpecularCapture(capture) : null;
  const resource = entry => ({
    id: entry.id, descriptor: entry.descriptor,
    parts: entry.parts.map(({ bytes, ...part }) => ({ ...part, sha256: hash(bytes) })),
  });
  const output = capture.output.find(entry => entry.id === 'group1:9');
  const incoming = capture.inputs.find(entry => entry.id === 'group1:8');
  let nonFiniteHalfWords = null;
  if (output?.descriptor.format === 'rgba16float') {
    nonFiniteHalfWords = 0;
    for (const part of output.parts) {
      const view = new DataView(part.bytes.buffer, part.bytes.byteOffset, part.bytes.byteLength);
      for (let offset = 0; offset < view.byteLength; offset += 2) {
        if ((view.getUint16(offset, true) & 0x7c00) === 0x7c00) nonFiniteHalfWords++;
      }
    }
  }
  return {
    schemaVersion: 1, kind: 'specular-capture-inventory', fileBytes: bytes.byteLength,
    sha256: hash(bytes), frame: capture.frame, bank: capture.manifest.bank,
    recordStride: capture.manifest.recordStride, targetGeneration: capture.targetGeneration,
    sampler: capture.sampler, views: capture.views, transport: capture.transport,
    stages: capture.manifest.stages.map(({ code, ...stage }) => ({
      ...stage, sourceBytes: Buffer.byteLength(code), sha256: hash(code),
    })),
    inputs: capture.inputs.map(resource), output: capture.output.map(resource),
    validationErrors: capture.validationErrors, nonFiniteHalfWords,
    semanticAdmission,
    outputEqualsIncoming: Boolean(incoming && output && incoming.parts.length === output.parts.length
      && incoming.parts.every((part, index) => Buffer.from(part.bytes).equals(output.parts[index].bytes))),
    limits: semantic ? 'CPU semantic preflight only; not WGSL validation, GPU replay or a performance measurement.'
      : 'Framing/range inventory only; not GPU replay, semantic admission or a performance measurement.',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || process.argv.length > 4) throw Error('Usage: node tools/inspect-specular-capture.mjs FILE [OUTPUT.json]');
  const report = inspectSpecularCapture(await readFile(input), { semantic: true });
  if (output) await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ fileBytes: report.fileBytes, sha256: report.sha256,
    frame: report.frame, stages: report.stages.length, inputs: report.inputs.length,
    outputs: report.output.length, tiles: report.transport.plan.tiles.length,
    nonFiniteHalfWords: report.nonFiniteHalfWords, outputEqualsIncoming: report.outputEqualsIncoming,
    semanticAdmission: report.semanticAdmission,
    output: output ?? null, limits: report.limits }, null, 2));
}
