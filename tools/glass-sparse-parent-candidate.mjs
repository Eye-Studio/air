import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { writeProShaders } from './export-pro-shaders.mjs';

const hash = code => createHash('sha256').update(code).digest('hex');
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../shaders/webgpu/ray-glass-transport-builder.js', import.meta.url), 'utf8'), context);
const functionRange = context.window.EngineGlassTransportBuilder.functionRange;
const call = 'glassStageRecords[recordIndex].parents[legIndex] = continuationExpandPrepared(glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);';
const sparseCall = 'continuationExpandSparse(recordIndex, legIndex, glassStageRecords[recordIndex].base.legs[legIndex], legIndex == 0u);';

export function sparseGlassParentCandidate(source) {
  const original = functionRange(source, 'continuationExpandPrepared').text;
  const signature = 'fn continuationExpandPrepared(leg: GlassStageLeg, alreadyResolved: bool) -> GlassContinuationParent';
  const init = '  var parent: GlassContinuationParent;';
  if (!original.startsWith(signature) || original.split(init).length !== 2
      || !original.endsWith('  return parent;\n}')) throw new Error('Prepared expansion value policy changed');
  if (source.split(call).length !== 2) throw new Error('Prepared expansion caller changed');
  const target = 'glassStageRecords[recordIndex].parents[legIndex]';
  const reset = ['skipAtm', 'waterMode', 'exiting', 'fresnel']
    .map(field => `  ${target}.${field} = 0.0;`).join('\n');
  const sparse = original
    .replace(signature, 'fn continuationExpandSparse(recordIndex: u32, legIndex: u32, leg: GlassStageLeg, alreadyResolved: bool)')
    .replace(init, reset)
    .replace(/\bparent\./g, `${target}.`)
    .replace('  return parent;\n}', '}');
  if (/\bparent\b/.test(sparse)) throw new Error('Unexpected parent value use');
  return { code: source.replace(call, sparseCall) + '\n' + sparse + '\n', original, sparse, call, sparseCall, reset, target };
}

export function buildSparseParentCandidate(directory) {
  const capture = JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
  const shader = capture.shaders.find(shader => shader.label === 'pro-glassExpand');
  if (!shader) throw new Error('Missing glass expansion capture');
  const source = readFileSync(join(directory, shader.file), 'utf8');
  if (hash(source) !== shader.sha256) throw new Error('Captured source hash mismatch');
  const { code } = sparseGlassParentCandidate(source);
  return { ...capture, candidate: { method: 'Sparse consumed-parent initialization', baselineSha256: shader.sha256, accepted: false },
    scope: 'Isolated glass writer experiment. Parent tails not read by active consumers remain stale. No production/image/FPS acceptance.',
    shaders: [{ ...shader, code, sha256: hash(code) }],
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) throw new Error('Usage: node tools/glass-sparse-parent-candidate.mjs <capture> <fresh-directory>');
  writeProShaders(buildSparseParentCandidate(resolve(input)), output);
  console.log('Generated isolated sparse parent experiment; production unchanged');
}
