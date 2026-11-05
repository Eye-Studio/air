import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { applyPointSmallAngle } from './point-small-angle-candidate.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = {
  'uniforms.bin': 'e081e2effcbfed6f39db2dc438a5bd4f0af604993d56c7fe76068134a2fc600d',
  'canonical.bin': 'f89ef1f8b3cc797479832525602dba328d461ed1ec1dfa5bbe100b48ca41b3e4',
  'rays.bin': 'd7d0a937a39a42e643d4084deda0d32bf3203944f7dbd7cf537271a73d801bcd',
  'canonical-numeric.wgsl': '3259ebbb912584ec8747fff6d0426d8e0750ac521ae81f2150a736c18508ed0c',
  'canonical-timing.wgsl': 'dc93cdd93c5ddff9e5ee244f82b8a80aba357d7a1a940e0f0edb9c169cfe1334',
};

export async function buildPointSmallAngleFixture(directory) {
  const original = {};
  for (const [file, expected] of Object.entries(pins)) {
    const bytes = await readFile(path.join(directory, file));
    if (sha(bytes) !== expected) throw Error('Pinned secondary source changed: ' + file);
    original[file] = bytes;
  }
  const loader = await loadRayTransport('specular');
  const range = loader.window.EngineWgslModuleSelector.functionRange;
  const files = {
    'uniforms.bin': original['uniforms.bin'], 'relief.bin': original['canonical.bin'],
    'rays-control.bin': original['rays.bin'], 'rays-candidate.bin': Buffer.from(original['rays.bin']),
    'new-to-original.bin': Buffer.from(Uint32Array.from({ length: 5052 }, (_, i) => i).buffer),
  };
  for (const kind of ['numeric', 'timing']) {
    const source = original['canonical-' + kind + '.wgsl'].toString('utf8');
    const marker = 'vec4u(id.x,837891u,0u,';
    if (source.split(marker).length !== 2) throw Error('Root identity source drift');
    files['control-' + kind + '.wgsl'] = source;
    files['candidate-' + kind + '.wgsl'] = applyPointSmallAngle(source, range).replace(marker, 'vec4u(id.x,837891u,1u,');
  }
  const fixture = { schema: 2, kind: 'secondary-coherence', method: 'guarded-point-small-angle-degree7',
    scope: 'Pinned frame75 canonical root with identity permutation; only two coordinate angles changed. Not full transport/FPS.',
    count: 5052, strideWords: 8, marker: 837891, entryPoint: 'secondaryMain', retainNumericWords: true,
    gate: { minBatchMs: 2, maxCostRatio: .85, allGeometryWordsExact: true, everyTimedDispatchChecked: true },
    limits: ['CPU arithmetic screen is not portable GPU certification', 'No ordinary source/default/pipeline changes',
      'Numeric differences abort timing; do not loosen this gate after seeing results'],
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha(bytes)])) };
  return { files, fixture };
}

export async function stagePointSmallAngleFixture(directory, destination) {
  if (![directory, destination].every(value => value && path.isAbsolute(value))
      || path.basename(path.dirname(destination)) !== 'tests'
      || !/^point-small-angle-qa-[a-z0-9-]+$/.test(path.basename(destination))) {
    throw Error('Absolute captured input and NEW private tests/point-small-angle-qa-* destination required');
  }
  const built = await buildPointSmallAngleFixture(directory);
  const runner = await readFile(new URL('../tests/helpers/captured-secondary-runner.mjs', import.meta.url));
  const html = await readFile(new URL('../tests/point-small-angle-gpu.html', import.meta.url));
  await mkdir(destination);
  for (const [name, bytes] of Object.entries(built.files)) await writeFile(path.join(destination, name), bytes, { flag: 'wx' });
  await writeFile(path.join(destination, 'runner.mjs'), runner, { flag: 'wx' });
  await writeFile(path.join(destination, 'index.html'), html, { flag: 'wx' });
  const receipt = { ...built.fixture, runnerSha256: sha(runner), htmlSha256: sha(html) };
  await writeFile(path.join(destination, 'fixture.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await stagePointSmallAngleFixture(...process.argv.slice(2)), null, 2));
}
