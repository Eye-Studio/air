import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { buildParentSolarCallerFixture, buildParentSkySunKernels } from './parent-solar-caller-fixture.mjs';
import { analyzeParentCallerReport } from './candidates/parent-caller-analysis.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

/** Completes the OTHER actual clear-Solar body callers:12 solar samples per
 * captured sky leaf and one camera-Sun query. Clip distances come from the
 * prior validated bit-exact initial-body pair, not a CPU reconstruction.
 */
export async function buildParentSkySunFixture(compressed, report, receipt, fixture) {
  const prior = analyzeParentCallerReport(report, receipt, fixture);
  if (prior.status !== 'EXACT') throw Error('Exact initial body pair required before reusing clipped paths');
  const words = Uint32Array.from(report.words), values = new Float32Array(words.buffer);
  const identity = { fixtureSHA256: receipt.fixtureSHA256, count: receipt.count };
  const initialReportSHA256 = sha(JSON.stringify(report));
  const body = await buildParentSolarCallerFixture(compressed);
  if (body.receipt.fixtureSHA256 !== identity.fixtureSHA256 || body.receipt.count !== identity.count) throw Error('Initial pair/capture generation mismatch');
  const source = new Float32Array(body.inputs.queries.buffer), packed = [], queries = [];
  for (let i = 0; i < body.receipt.count; i++) {
    const q = body.receipt.queries[i]; if (q.caller !== 0) continue;
    for (let lane = 0; lane < 12; lane++) {
      packed.push(0, 0, 0, 0, ...source.subarray(i * 16 + 4, i * 16 + 7), 0,
        values[i * 8], 0, 0, 0, 3, q.index, lane, 0);
      queries.push({ caller: 3, index: q.index, sampleIndex: lane });
    }
  }
  const firstSky = body.receipt.queries.find(q => q.caller === 0);
  if (!firstSky) throw Error('Captured sky leaves required');
  packed.push(0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 4, firstSky.index, 0, 0);
  queries.push({ caller: 4, index: firstSky.index });
  if (queries.length !== 10957) throw Error('Captured sky Sun caller count');
  const kernels = await buildParentSkySunKernels(body.capturedSource), count = queries.length;
  const inputs = { ...body.inputs, queries: new Uint8Array(Float32Array.from(packed).buffer) };
  const paired = { ...body.fixture, ...kernels,
    buffers: body.fixture.buffers.map(b => b.id === 'output' ? { ...b, size: count * 32 } : b),
    dispatch: [Math.ceil(count / 32), 1, 1], outputBytes: count * 32 };
  const nextReceipt = { schema: 1, count, queries, captureSHA256: body.receipt.captureSHA256,
    scope: 'Actual frame75 SKY atmosphere12-sample solar-body queries plus camera-Sun double bias, using prior exact GPU body clip distances. Not full integral/radiance, frame timing, FPS or runtime admission.',
    initialFixtureSHA256: identity.fixtureSHA256, initialReportSHA256,
    codeSHA256: sha(kernels.code), comparisonCodeSHA256: sha(kernels.comparisonCode), fixtureSHA256: sha(JSON.stringify(paired)),
    inputSHA256: Object.fromEntries(Object.entries(inputs).map(([name, data]) => [name, sha(data)])) };
  return { fixture: paired, receipt: nextReceipt, inputs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [archive, priorDirectory, destination, ...extra] = process.argv.slice(2);
  if (!archive || !priorDirectory || !destination || extra.length) throw Error('Usage: parent-sky-sun-fixture.mjs frame75.airatm.gz prior-body-directory NEW-output');
  const prior = resolve(priorDirectory), load = async name => JSON.parse(await readFile(join(prior, name + '.json'), 'utf8'));
  const report = await load('report'), receipt = await load('receipt'), fixture = await load('fixture');
  for (const [name, expected] of Object.entries(receipt.inputSHA256)) {
    if (sha(await readFile(join(prior, name + '.bin'))) !== expected) throw Error('Prior input file hash: ' + name);
  }
  const built = await buildParentSkySunFixture(await readFile(resolve(archive)), report, receipt, fixture), out = resolve(destination);
  await mkdir(out);
  for (const [name, bytes] of Object.entries(built.inputs)) await writeFile(join(out, name + '.bin'), bytes, { flag: 'wx' });
  await writeFile(join(out, 'fixture.json'), JSON.stringify(built.fixture), { flag: 'wx' });
  await writeFile(join(out, 'receipt.json'), JSON.stringify(built.receipt), { flag: 'wx' });
  console.log(JSON.stringify({ count: built.receipt.count, codeSHA256: built.receipt.codeSHA256,
    comparisonCodeSHA256: built.receipt.comparisonCodeSHA256 }));
}
