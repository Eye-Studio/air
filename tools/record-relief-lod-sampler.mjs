import { readFile, writeFile, mkdir, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).map(arg => {
  const match = arg.match(/^--(input|initial|exe|out)=(.+)$/);
  if (!match || !path.isAbsolute(match[2])) throw Error('Expected absolute --input --initial --exe --out paths');
  return [match[1], match[2]];
}));
if (Object.keys(args).length !== 4) throw Error('Four explicit paths required');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = async file => JSON.parse(await readFile(file, 'utf8'));
const inputs = await json(path.join(args.input, 'inputs.json'));
if (inputs.schema !== 'air-relief-lod-sampler-inputs-v1' || inputs.cases.length !== 7) throw Error('Unexpected input cases');
if (sha(await readFile(path.join(args.input, 'sampler.wgsl'))) !== inputs.shaderSha256
  || sha(await readFile(path.join(args.input, 'queries.bin'))) !== inputs.queriesSha256) throw Error('Input content identity');
const results = [];
for (const item of [...inputs.cases, inputs.negativeControl]) {
  if (!/^[a-z\d-]+\.json$/.test(item.fixture)) throw Error('Unexpected fixture name');
  const fixture = await json(path.join(args.input, item.fixture));
  if (!/^[a-z\d.-]+$/.test(fixture.packetFile)) throw Error('Unexpected packet filename');
  if (item.packetSha256 && sha(await readFile(path.join(args.input, fixture.packetFile))) !== item.packetSha256) {
    throw Error('GPU packet identity');
  }
  const file = item.fixture.replace('.json', '.result.json');
  const result = await json(path.join(args.input, file));
  if (result.schema !== 'air-relief-lod-sampler-probe-result-v1' || result.count !== inputs.queryCount
    || result.adapterInfo?.backend !== 'Vulkan' || result.uncapturedErrorCount !== 0
    || (item.mustFail ? result.ok !== false || result.mismatchCount !== inputs.queryCount
      : result.ok !== true || result.mismatchCount !== 0 || result.errors.length)) throw Error(`Acceptance failed: ${file}`);
  results.push({ file, fixtureSha256: sha(await readFile(path.join(args.input, item.fixture))),
    resultSha256: sha(await readFile(path.join(args.input, file))), expectedFailure: !!item.mustFail, ...result });
}
const initialFile = path.join(args.initial, 'level-0.result.json'), initial = await json(initialFile);
if (initial.ok || initial.mismatchCount !== 1 || !initial.errors.some(e => e.index === 147 && e.valid === '1.0' && e.height === 'NaN')) {
  throw Error('Missing initial NaN-coordinate regression');
}
for (let current = path.dirname(path.resolve(args.out)); ; current = path.dirname(current)) {
  const info = await lstat(current);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error('Linked output parent');
  if (current === path.dirname(current)) break;
}
await mkdir(args.out);
const write = (file, bytes) => writeFile(path.join(args.out, file), bytes, { flag: 'wx' });
await write('inputs.json', JSON.stringify(inputs, null, 2) + '\n');
await write('sampler.wgsl', await readFile(path.join(args.input, 'sampler.wgsl')));
await write('initial-nan-coordinate-failure.json', JSON.stringify(initial, null, 2) + '\n');
for (const result of results) await write(result.file, await readFile(path.join(args.input, result.file)));
const report = { schema: 'air-relief-lod-sampler-acceptance-v1',
  scope: 'standalone normalized raw-height sampler only; not renderer/root/FPS/native game parity',
  sourceGeneration: inputs.provenance.sourceHeightSha256, executableSha256: sha(await readFile(args.exe)),
  shaderSha256: inputs.shaderSha256, queriesSha256: inputs.queriesSha256,
  queryCountPerCase: inputs.queryCount, positiveCases: results.filter(r => !r.expectedFailure).length,
  negativeControl: 'omitted-store: all output lanes remain poisoned; expected failure',
  initialRegression: 'NaN coordinate escaped floating comparison guard; fixed with exponent bit validation',
  results, limits: ['Host clock timings are not GPU timestamps or FPS', 'Vulkan hardware only, no browser/Metal/phone/VR test',
    'No field blending, global geographic sampling, root/normal/seam/visibility admission',
    'Expected artifact/source digests must be anchored in trusted provenance'] };
await write('report.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ scope: report.scope, positiveCases: report.positiveCases,
  negativeControlPassed: true, shaderSha256: report.shaderSha256,
  maximumErrorM: Math.max(...results.filter(r => !r.expectedFailure).map(r => r.maxError)) }, null, 2));
