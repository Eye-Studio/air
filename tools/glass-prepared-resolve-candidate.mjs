import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { writeProShaders } from './export-pro-shaders.mjs';

export function preparedGlassResolveCandidate(source) {
  const value = source.match(/^fn continuationExpand\(leg: GlassStageLeg\) -> GlassContinuationParent \{\n[\s\S]*?^\}/m)?.[0];
  const query = '    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);';
  const caller = 'continuationExpand(glassStageRecords[recordIndex].base.legs[legIndex])';
  if (!value || value.split(query).length !== 2 || source.split(caller).length !== 2) throw new Error('Prepared glass resolve policy changed');
  const prepared = value.replace('fn continuationExpand(leg: GlassStageLeg)',
    'fn continuationExpandPrepared(leg: GlassStageLeg, alreadyResolved: bool)')
    .replace(query, '    if (!alreadyResolved) { resolved = resolveSceneHit(leg.ro, leg.rd, 1.0); }');
  return { value, prepared, code: source.replace(value, prepared).replace(caller,
    'continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u)') };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) throw new Error('Usage: node tools/glass-prepared-resolve-candidate.mjs <capture-directory> <fresh-directory>');
  const capture = JSON.parse(readFileSync(join(input, 'manifest.json'), 'utf8'));
  const shader = capture.shaders.find(shader => shader.label === 'pro-glassExpand');
  if (!shader) throw new Error('Missing glass expansion capture');
  const source = readFileSync(join(input, shader.file), 'utf8');
  const hash = code => createHash('sha256').update(code).digest('hex');
  if (hash(source) !== shader.sha256) throw new Error('Captured source hash mismatch');
  const { code } = preparedGlassResolveCandidate(source);
  writeProShaders({ ...capture, candidate: { method: 'Reuse resolved transmission preparation hit for leg0 only',
    baselineSha256: shader.sha256, accepted: false },
    scope: 'Isolated prepared-producer precondition experiment, not runtime acceptance.',
    shaders: [{ ...shader, code, sha256: hash(code) }] }, output);
  console.log('Generated isolated prepared glass resolve experiment; production unchanged');
}
