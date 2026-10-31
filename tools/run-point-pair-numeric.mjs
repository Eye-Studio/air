import { readFile, writeFile, realpath, stat, mkdtemp, access } from 'node:fs/promises';
import { resolve, join, basename, isAbsolute, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkPointPairResults } from './candidates/point-pair-result-check.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exec = promisify(execFile);
async function execute(executable, args) {
  await exec(executable, args, { windowsHide: true, timeout: 300000, maxBuffer: 1024 * 1024 });
  return { exitCode: 0 };
}
async function missing(path) {
  try { await access(path); return false; } catch (error) { if (error.code === 'ENOENT') return true; throw error; }
}

/** execute injection is for bounded Node tests only; default invokes the native executor serially. */
export async function runPointPairNumeric(directory, executable, { execute: invoke = execute } = {}) {
  if (typeof directory !== 'string' || !directory || typeof executable !== 'string' || !isAbsolute(executable)
      || typeof invoke !== 'function') throw TypeError('Fixture directory and absolute executor required');
  if (!(await stat(executable)).isFile()) throw Error('Executor must be a file');
  const dir = await realpath(resolve(directory)), snapshots = new Map();
  async function snapshot(name, expected) {
    if (typeof name !== 'string' || name !== basename(name) || !name || name === '.' || name === '..'
        || /[\\/:]/.test(name)) throw Error('Local fixture filename required');
    const path = join(dir, name), actual = await realpath(path);
    if (relative(dir, actual).startsWith('..') || isAbsolute(relative(dir, actual))) throw Error('Fixture path escapes directory');
    const info = await stat(actual);
    if (!info.isFile() || info.size > 128 * 1024 * 1024) throw Error('Fixture file budget');
    const bytes = await readFile(path), digest = sha(bytes);
    if (expected !== undefined && (!hash(expected) || digest !== expected)) throw Error('Payload hash mismatch: ' + name);
    const previous = snapshots.get(name);
    if (previous && previous.sha256 !== digest) throw Error('Input changed during snapshot: ' + name);
    const entry = { path, resolvedPath: actual, sha256: digest, bytes };
    snapshots.set(name, entry); return entry;
  }
  const receiptEntry = await snapshot('receipt.json'), receipt = JSON.parse(receiptEntry.bytes.toString('utf8'));
  if (receipt.schema !== 1 || !Array.isArray(receipt.scenarios) || !receipt.scenarios.length || receipt.scenarios.length > 8
      || !hash(receipt.codeSHA256?.original) || !hash(receipt.codeSHA256?.candidate)) throw Error('Invalid point-pair receipt');
  const jobs = [], scenarios = [], names = new Set(), fixtureNames = new Set();
  for (const scenario of receipt.scenarios) {
    if (!scenario || typeof scenario.name !== 'string' || !/^[a-z0-9-]{1,64}$/.test(scenario.name)
        || names.has(scenario.name) || ![3, 4].includes(scenario.version) || scenario.parentVersion !== 1
        || !Number.isInteger(scenario.count) || scenario.count < 1 || scenario.count > 100000) throw Error('Invalid scenario receipt');
    names.add(scenario.name);
    const arms = scenario.version === 4 ? ['original', 'candidate', 'camera-zero'] : ['original', 'candidate'];
    if (!scenario.fixtures || Object.keys(scenario.fixtures).length !== arms.length
        || arms.some(arm => typeof scenario.fixtures[arm] !== 'string')
        || (scenario.version === 4 && (!scenario.controlFile || !hash(scenario.inputSHA256?.control)))) {
      throw Error('Required scenario fixtures/control missing');
    }
    const inputs = {};
    for (const key of ['cases', 'camera', 'relief']) {
      if (!hash(scenario.inputSHA256?.[key])) throw Error('Required input hash missing');
      inputs[key] = await snapshot(scenario.files?.[key], scenario.inputSHA256[key]);
    }
    if (scenario.version === 4) inputs.control = await snapshot(scenario.controlFile, scenario.inputSHA256.control);
    const scenarioJobs = [];
    for (const arm of arms) {
      const name = scenario.fixtures[arm];
      if (fixtureNames.has(name)) throw Error('Fixture reused across scenarios/arms');
      fixtureNames.add(name);
      const fixtureEntry = await snapshot(name), fixture = JSON.parse(fixtureEntry.bytes.toString('utf8'));
      const codeSHA256 = receipt.codeSHA256[arm === 'original' ? 'original' : 'candidate'];
      if (fixture.schema !== 1 || typeof fixture.code !== 'string' || fixture.code.length > 2 * 1024 * 1024
          || sha(fixture.code) !== codeSHA256 || fixture.entryPoint !== 'pointPairNumericMain'
          || JSON.stringify(fixture.dispatch) !== JSON.stringify([Math.ceil(scenario.count / 32), 1, 1])
          || fixture.output !== 'result' || fixture.outputBytes !== scenario.count * 64
          || fixture.completion?.strideWords !== 16 || fixture.completion?.offsetWords !== 15
          || fixture.completion?.value !== 0x70707231) throw Error('Fixture contract/code hash mismatch');
      const expectedBuffers = [
        { id: 'cases', path: scenario.files.cases, kind: 'storage' },
        { id: 'result', size: scenario.count * 64, kind: 'storage' },
        { id: 'camera', path: scenario.files.camera, kind: 'uniform' },
        { id: 'relief', path: arm === 'camera-zero' ? scenario.controlFile : scenario.files.relief, kind: 'storage' },
      ];
      const groups = [[{ binding: 0, buffer: 'cases' }, { binding: 1, buffer: 'result' },
        { binding: 2, buffer: 'camera' }, { binding: 18, buffer: 'relief' }]];
      if (JSON.stringify(fixture.buffers) !== JSON.stringify(expectedBuffers)
          || JSON.stringify(fixture.groups) !== JSON.stringify(groups)) throw Error('Fixture buffer/binding mismatch');
      if (inputs.cases.bytes.length !== scenario.count * 32 || inputs.camera.bytes.length !== 16) throw Error('Input byte layout mismatch');
      const job = { arm, scenario: scenario.name, fixtureEntry, codeSHA256,
        inputSHA256: { cases: inputs.cases.sha256, camera: inputs.camera.sha256,
          relief: (arm === 'camera-zero' ? inputs.control : inputs.relief).sha256 } };
      jobs.push(job); scenarioJobs.push(job);
    }
    scenarios.push({ scenario, jobs: scenarioJobs });
  }
  if (receipt.count !== receipt.scenarios.reduce((n, s) => n + s.count, 0)
      || receipt.fixtureCount !== jobs.length) throw Error('Receipt aggregate mismatch');
  async function unchanged() {
    for (const [name, entry] of snapshots) {
      if (await realpath(entry.path) !== entry.resolvedPath || sha(await readFile(entry.path)) !== entry.sha256) {
        throw Error('Fixture/input mutated: ' + name);
      }
    }
  }
  await unchanged();
  const runDirectory = await mkdtemp(join(dir, 'run-')), reports = [];
  for (const job of jobs) {
    const reportPath = join(runDirectory, `${job.scenario}-${job.arm}-report.json`);
    if (!(await missing(reportPath))) throw Error('Report path already exists');
    await unchanged();
    let failure, outcome;
    try { outcome = await invoke(executable, [job.fixtureEntry.path, reportPath]); }
    catch (error) { failure = error; }
    await unchanged(); // Also check after a failed child; never accept mutated fixtures.
    if (failure !== undefined) throw failure;
    if (outcome?.exitCode !== 0) throw Error('Executor failed: ' + job.scenario + '/' + job.arm);
    if (await missing(reportPath)) throw Error('Executor report missing');
    const info = await stat(reportPath);
    if (!info.isFile() || info.size > 64 * 1024 * 1024 || await realpath(reportPath) !== reportPath) throw Error('Report file type/budget');
    const bytes = await readFile(reportPath), report = JSON.parse(bytes.toString('utf8'));
    job.report = report;
    reports.push({ scenario: job.scenario, arm: job.arm, executable, fixturePath: job.fixtureEntry.path,
      reportPath, fixtureSHA256: job.fixtureEntry.sha256, inputSHA256: job.inputSHA256,
      codeSHA256: job.codeSHA256, reportSHA256: sha(bytes) });
  }
  const comparisons = scenarios.map(({ scenario, jobs: group }) => ({ scenario: scenario.name,
    count: scenario.count, version: scenario.version, codeSHA256: receipt.codeSHA256,
    comparison: checkPointPairResults(group[0].report, group[1].report,
      scenario.version === 4 ? group[2].report : null, scenario.count) }));
  await unchanged();
  for (const report of reports) {
    if (sha(await readFile(report.reportPath)) !== report.reportSHA256) throw Error('Report mutated after readback');
  }
  const envelope = { schema: 1, status: 'PASS', fixtureDirectory: dir, runDirectory,
    receiptSHA256: receiptEntry.sha256, count: receipt.count, reports, comparisons,
    scope: 'Fresh serial numeric executions bound to fixture/code/input/report hashes. Synthetic geometry equality and v4 camera-field controls only; no timing, FPS, host publication or production admission.' };
  await writeFile(join(runDirectory, 'result.json'), JSON.stringify(envelope, null, 2), { flag: 'wx' });
  return envelope;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [directory, executable, ...extra] = process.argv.slice(2);
  if (!directory || !executable || extra.length) throw Error('Usage: run-point-pair-numeric.mjs <fixture-dir> <absolute-executor-exe>');
  console.log(JSON.stringify(await runPointPairNumeric(directory, executable)));
}
