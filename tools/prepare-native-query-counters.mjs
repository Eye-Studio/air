import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { instrumentSpecularQueries } from '../rhi/specular-query-counters.mjs';

const [input, output] = process.argv.slice(2);
if (!path.isAbsolute(input ?? '') || !path.isAbsolute(output ?? '') || input === output) {
  throw Error('Absolute capture and NEW request JSON paths required');
}
const bytes = await readFile(input);
const sha = value => createHash('sha256').update(value).digest('hex');
if (sha(bytes) !== '1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d') {
  throw Error('Exact active actor frame712 required');
}
const capture = decodeSpecularCapture(bytes);
validateSpecularCapture(capture);
const original = capture.manifest.stages.find(s => s.id === 'specularExpand').code;
const width = capture.frame.targetWidth, height = capture.frame.targetHeight;
const transformed = instrumentSpecularQueries(original, { width, height });
const request = { schemaVersion: 1, stageId: 'specularExpand', width, height,
  captureSha256: sha(bytes), originalSha256: sha(original), codeSha256: sha(transformed.code),
  code: transformed.code, channels: transformed.channels };
await writeFile(output, JSON.stringify(request), { flag: 'wx' });
console.log(JSON.stringify({ output, captureSha256: request.captureSha256,
  codeSha256: request.codeSha256, width, height, performanceAccepted: false }));
