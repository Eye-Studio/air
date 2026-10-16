import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { writeProShaders } from './export-pro-shaders.mjs';

const hash = code => createHash('sha256').update(code).digest('hex');
const serial = `  for (var legIndex = 0u; legIndex < legCount; legIndex++) {
    glassStageRecords[recordIndex].parents[legIndex] = continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);
  }`;
const parallel = `  let legIndex = gid.z;
  if (legIndex >= 3u || legIndex >= legCount) { return; }
  glassStageRecords[recordIndex].parents[legIndex] = continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);`;

// Isolated experiment: the host must dispatch three Z workgroups explicitly.
export function parallelGlassExpandCandidate(source) {
  if (source.split(serial).length !== 2) throw new Error('Serial glass expansion policy changed');
  if (!/@workgroup_size\(8, 8(?:, 1)?\)/.test(source)) throw new Error('Glass workgroup shape changed');
  return { code: source.replace(serial, parallel), serial, parallel, workgroupsZ: 3 };
}

export function buildParallelGlassExpandCandidate(directory) {
  const capture = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  const shader = capture.shaders.find(shader => shader.label === 'pro-glassExpand');
  if (!shader) throw new Error('Missing glass expansion capture');
  const source = readFileSync(join(directory, shader.file), 'utf8');
  if (hash(source) !== shader.sha256) throw new Error('Captured source hash mismatch');
  const { code } = parallelGlassExpandCandidate(source);
  return { ...capture,
    candidate: { method: 'Independent glass parent per dispatch Z lane',
      baselineSha256: shader.sha256, workgroupsZ: 3, accepted: false },
    scope: 'Isolated compile experiment; unchanged optics and helpers. Not production dispatch or scene/FPS acceptance.',
    shaders: [{ ...shader, code, sha256: hash(code) }],
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) throw new Error('Usage: node tools/glass-parallel-expand-candidate.mjs <capture> <fresh-directory>');
  writeProShaders(buildParallelGlassExpandCandidate(resolve(input)), output);
  console.log('Generated isolated parallel glass expansion; production unchanged');
}
