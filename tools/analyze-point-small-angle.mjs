import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateSecondaryRows } from '../tests/helpers/captured-secondary-runner.mjs';
import { buildPointSmallAngleFixture } from './stage-point-small-angle-qa.mjs';

export function analyzePointSmallAngleRejection(report, expected) {
  if (report?.state !== 'complete' || report.ok !== false || report.retired !== true
      || expected?.method !== 'guarded-point-small-angle-degree7' || expected.count !== 5052
      || !Array.isArray(report.errors) || report.errors.length !== 1
      || !/^Error: Secondary (?:geometry at \d+:[0-3]|per-ray queries at \d+)(?:\n|$)/.test(report.errors[0])
      || ['validationErrors', 'uncapturedErrors', 'deviceLosses'].some(k => !Array.isArray(report[k]) || report[k].length)
      || report.timing?.checkedDispatches !== 0 || report.timing?.checkedRows !== 0
      || report.timing?.rawMs?.length !== 2 || report.timing.rawMs.some(a => !Array.isArray(a) || a.length)) {
    throw Error('Expected retired numeric rejection before timing, without GPU errors');
  }
  if (!report.hashes || Object.keys(report.hashes).length !== Object.keys(expected.files).length
      || Object.entries(expected.files).some(([name, hash]) => report.hashes[name] !== hash
        || report.fixture?.files?.[name] !== hash)) throw Error('Independent fixture/source identity differs');
  const count = expected.count;
  if (!Array.isArray(report.numericWords) || report.numericWords.length !== 2
      || report.numericWords.some(a => !Array.isArray(a) || a.length !== count * 8
        || a.some(n => !Number.isSafeInteger(n) || n < 0 || n > 0xffffffff))) throw Error('Complete raw word inventory required');
  const words = report.numericWords.map(a => Uint32Array.from(a));
  const floats = words.map(a => new Float32Array(a.buffer));
  const arms = words.map((a, arm) => validateSecondaryRows(a, null, arm, count, expected.marker, true));
  const components = [0, 0, 0, 0], examples = [];
  let changedRows = 0, lostHits = 0, gainedHits = 0, queryRows = 0, maxDistanceDelta = 0;
  for (let row = 0; row < count; row++) {
    const at = row * 8;
    for (const f of floats) if (f[at] < 0 && [1, 2, 3].some(i => f[at + i] !== 0)) throw Error('Invalid miss geometry');
    let changed = false;
    for (let component = 0; component < 4; component++) {
      if (words[0][at + component] !== words[1][at + component]) { components[component]++; changed = true; }
    }
    changedRows += Number(changed);
    const a = floats[0][at], b = floats[1][at];
    lostHits += Number(a >= 0 && b < 0); gainedHits += Number(a < 0 && b >= 0);
    queryRows += Number(words[0][at + 7] !== words[1][at + 7]);
    if (a >= 0 && b >= 0) maxDistanceDelta = Math.max(maxDistanceDelta, Math.abs(a - b));
    if (changed && examples.length < 16) examples.push({ row, reference: a, candidate: b,
      deltaMetres: b - a, residuals: [floats[0][at + 1], floats[1][at + 1]],
      queries: [words[0][at + 7], words[1][at + 7]] });
  }
  if (changedRows + queryRows === 0) throw Error('No mismatch explains numeric rejection');
  return { decision: 'NUMERIC_EXACT_GATE_REJECT', count, arms, changedRows, componentWordDifferences: components,
    lostHits, gainedHits, queryRows, maxDistanceDeltaMetres: maxDistanceDelta, examples,
    timing: 'NOT_RUN; predeclared exactness gate failed',
    scope: 'Not proof of worse visual accuracy, speed, a portable error certificate or first-root equivalence',
    followup: 'No default promotion or gate relaxation. An intentional bounded-error route needs its own justified quality contract.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [raw, input, output] = process.argv.slice(2);
  if (![raw, input, output].every(p => p && path.isAbsolute(p))) throw Error('Absolute raw report, authentic input and new output paths required');
  const { fixture } = await buildPointSmallAngleFixture(input);
  const analysis = analyzePointSmallAngleRejection(JSON.parse(await readFile(raw, 'utf8')), fixture);
  await writeFile(output, JSON.stringify(analysis, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(analysis, null, 2));
}
