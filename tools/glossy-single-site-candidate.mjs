import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { writeProShaders } from './export-pro-shaders.mjs';

const hash = code => createHash('sha256').update(code).digest('hex');
const centerStore = '  glossyStageRecords[recordIndex].samples[0] = glossyExpandSample(base.reflOrigin, base.reflDir, 0.0, 1.4);\n';
const loopStart = '  for (var i = 1; i < rayCount; i = i + 1) {\n';
const offsetTail = '    glossyStageRecords[recordIndex].samples[i] = glossyExpandSample(base.reflOrigin, sampleDir, 1.0, w);\n  }\n}';

function splitOnce(source, marker) {
  const parts = source.split(marker);
  if (parts.length !== 2) throw new Error(`Glossy single-site policy changed: ${marker}`);
  return parts;
}

export function singleSiteGlossyCandidate(source) {
  const original = source.match(/^fn glossyStageExpandStored\(recordIndex: u32\) \{\n[\s\S]*?^\}/m)?.[0];
  if (!original || !original.endsWith(offsetTail)) throw new Error('Glossy indexed expansion shape changed');
  const [prefix, rest] = splitOnce(original, centerStore);
  const [center, offsets] = splitOnce(rest, loopStart);
  const [offsetBody, suffix] = splitOnce(offsets, offsetTail);
  if (suffix) throw new Error('Unexpected glossy expansion suffix');
  let centerBody = center.replace('  let centerHit = glossyStageRecords[recordIndex].samples[0].hit;', '  let centerHit = sample.hit;');
  if (centerBody === center) throw new Error('Center hit read changed');
  const [beforeCount, afterCount] = splitOnce(centerBody, '  var rayCount = 1;\n');
  centerBody = beforeCount + afterCount;
  const direction = offsetBody.replace('    var sampleDir = base.reflDir;\n', '')
    .replace('    var w = 0.85;', '    w = 0.85;');
  if (direction === offsetBody || /var sampleDir|var w/.test(direction)) throw new Error('Offset setup changed');
  const unified = prefix + '  var rayCount = 1;\n'
    + '  for (var i = 0; i < rayCount; i = i + 1) {\n'
    + '    var sampleDir = base.reflDir;\n    var useApprox = 0.0;\n    var w = 1.4;\n'
    + '    if (i > 0) {\n' + direction + '      useApprox = 1.0;\n    }\n'
    + '    let sample = glossyExpandSample(base.reflOrigin, sampleDir, useApprox, w);\n'
    + '    glossyStageRecords[recordIndex].samples[i] = sample;\n'
    + '    if (i == 0) {\n' + centerBody + '    }\n  }\n}';
  if ((unified.match(/\bglossyExpandSample\(/g) || []).length !== 1) throw new Error('One expansion call site required');
  return { code: source.replace(original, unified), original, unified, centerBody, direction };
}

export function buildSingleSiteGlossyCandidate(directory) {
  const capture = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  const shader = capture.shaders.find(shader => shader.label === 'pro-glossyExpand');
  if (!shader) throw new Error('Missing glossy expansion capture');
  const source = readFileSync(join(directory, shader.file), 'utf8');
  if (hash(source) !== shader.sha256) throw new Error('Captured source hash mismatch');
  const { code } = singleSiteGlossyCandidate(source);
  return { ...capture, candidate: { method: 'One ordered expansion call site for center and rough rays',
    baselineSha256: shader.sha256, accepted: false },
    scope: 'Isolated single-call-site compile experiment; no production or numeric/scene/FPS acceptance.',
    shaders: [{ ...shader, code, sha256: hash(code) }] };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) throw new Error('Usage: node tools/glossy-single-site-candidate.mjs <indexed-capture> <fresh-directory>');
  writeProShaders(buildSingleSiteGlossyCandidate(resolve(input)), output);
  console.log('Generated isolated single-site glossy experiment; production unchanged');
}
