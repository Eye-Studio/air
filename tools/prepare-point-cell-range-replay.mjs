import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { reusePointCellRanges } from './point-cell-range-reuse.mjs';
const [input, output] = process.argv.slice(2);
if (![input, output].every(p => p && path.isAbsolute(p)) || input === output) throw Error('Absolute capture and NEW plan paths required');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = await readFile(input), captureSha256 = sha(bytes);
if (captureSha256 !== '1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d') throw Error('Exact active712 required');
const capture = decodeSpecularCapture(bytes);
const original = capture.manifest.stages.find(s => s.id === 'specularExpand').code;
const loaded = await loadRayTransport('specular');
const candidate = reusePointCellRanges(original, loaded.window.EngineWgslModuleSelector.functionRange);
await writeFile(output, JSON.stringify({ schemaVersion: 1, captureSha256, stageId: 'specularExpand',
  originalSha256: sha(original), codeSha256: sha(candidate), code: candidate }), { flag: 'wx' });
console.log(JSON.stringify({ output, captureSha256, originalSha256: sha(original), codeSha256: sha(candidate) }));
