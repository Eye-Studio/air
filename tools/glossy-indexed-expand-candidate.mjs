import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { writeProShaders } from './export-pro-shaders.mjs';

const hash = code => createHash('sha256').update(code).digest('hex');
const header = 'fn glossyStageExpand(input: GlossyContinuationPixel) -> GlossyContinuationPixel {\n  var pixel = input;';
const tail = '  return pixel;\n}';
const caller = '  let continuation = glossyStageRecords[recordIndex];\n  glossyStageRecords[recordIndex] = glossyStageExpand(continuation);';

export function indexedGlossyExpandCandidate(source) {
  const value = source.match(/^fn glossyStageExpand\(input: GlossyContinuationPixel\) -> GlossyContinuationPixel \{\n[\s\S]*?^\}/m)?.[0];
  if (!value || !value.startsWith(header) || !value.endsWith(tail)) throw new Error('Glossy expansion policy changed');
  if (source.split(caller).length !== 2 || source.includes('glossyStageExpandStored')) throw new Error('Glossy caller changed');
  const body = value.slice(header.length, -tail.length);
  // Preserve all arithmetic/branches; only the pixel container changes address.
  const stored = 'fn glossyStageExpandStored(recordIndex: u32) {'
    + body.replace(/\bpixel\b/g, 'glossyStageRecords[recordIndex]') + '}';
  return { code: source.replace(value, stored).replace(caller, '  glossyStageExpandStored(recordIndex);'), value, stored };
}

export function buildGlossyExpandCandidate(directory) {
  const capture = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  const shader = capture.shaders.find(shader => shader.label === 'pro-glossyExpand');
  if (!shader) throw new Error('Missing captured glossy expansion');
  const source = readFileSync(join(directory, shader.file), 'utf8');
  if (hash(source) !== shader.sha256) throw new Error('Captured source hash mismatch');
  const { code } = indexedGlossyExpandCandidate(source);
  return { ...capture, candidate: { method: 'Indexed pixel expansion writes; unchanged sample helper and equations',
    baselineSha256: shader.sha256, accepted: false },
    scope: 'Isolated compile experiment, NOT production code or semantic/runtime acceptance.',
    shaders: [{ ...shader, code, sha256: hash(code) }] };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) throw new Error('Usage: node tools/glossy-indexed-expand-candidate.mjs <capture-directory> <fresh-directory>');
  writeProShaders(buildGlossyExpandCandidate(resolve(input)), output);
  console.log('Generated isolated glossy expansion experiment; production unchanged');
}
