import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import {
  ROCKET_PAIR_BOOTSTRAP_OWNER_DEADLINE_MS,
  ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS,
  ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS,
  ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY,
  ROCKET_POST_READY_WITNESS_TRANSMISSION_PROFILE_ENV,
  ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS,
  ROCKET_POST_READY_WITNESS_OWNER_RESERVED_MS,
  ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS,
  ROCKET_POST_READY_WITNESS_SAMPLE_COUNT,
  ROCKET_POST_READY_WITNESS_WARM_EXCLUDE,
  ROCKET_POST_READY_WORKER_EVIDENCE_RESERVE_MS,
  ROCKET_POST_READY_WORKER_SLOT_MS,
  applyRocketPostReadyWitness,
  assertPinnedRocketRhiFrameHarness,
  assertPostReadyWitnessGpuSeries,
  computePostReadyGpuPassDiagnostics,
  assertPostReadyWitnessTransmissionProfile,
  assertRocketPostReadyWitnessTimeoutOrdering,
  verifyNoPrimaryTransmissionProfileSources,
  sha256Hex,
} from './candidates/rocket-post-ready-witness.mjs';

export { ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS } from './candidates/rocket-post-ready-witness.mjs';

const worktreeRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const ROCKET_POST_READY_CONTROL_DEFAULTS = Object.freeze({
  toolsSource: 'C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl',
  archiveDir: 'D:/Air-QA-Temp-20261120/rocket-specular-loop-hdr-run5-control',
  rhiRoot: 'D:/AirGlassRelease',
  dawnModule: 'D:/AirBmngSeamQA/output-lens-dawn-20261202/node_modules/webgpu/index.js',
  webDepsRoot: 'D:/AirOrbitB639Run-20261130/web-deps-20261201',
  stagingParent: 'D:/AirV4NumericQA/.air-agents',
  httpsOrigin: 'https://localhost:4198/',
  globalReliefSha256: 'af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67',
  wgslDirectPrefix: '2ed0bde53b501c17',
  wgslSpecularPrefix: '8a37de050cf6020e',
  stagingCapBytes: 300 * 1024 * 1024,
});

const HARNESS_REL = 'tools/rocket-rhi-frame-gpu.mjs';
const HARNESS_SIBLING_DIRS = ['shaders', 'engine', 'assets', 'rhi', 'tests', 'env', 'native'];

function harnessSiblingSource(toolsSource, rhiRoot, dir) {
  if (dir === 'assets' && existsSync(join(rhiRoot, 'assets'))) {
    return join(rhiRoot, 'assets');
  }
  return join(toolsSource, dir);
}

async function linkHarnessSiblings(toolsSource, rhiRoot, stagingRoot) {
  for (const dir of HARNESS_SIBLING_DIRS) {
    const src = harnessSiblingSource(toolsSource, rhiRoot, dir);
    const dest = join(stagingRoot, dir);
    if (!existsSync(src)) throw Error(`Harness sibling missing in toolsSource: ${dir}`);
    if (existsSync(dest)) continue;
    await symlink(src, dest, process.platform === 'win32' ? 'junction' : 'dir');
  }
}
const PROFILING_QUERY_FROM = "location:{search:'?framePerf=1&gpuPassPerf=1',hostname:'localhost'}}}";
const PROFILING_QUERY_TO = "location:{search:'?framePerf=1&gpuPassPerf=1&gpuStagePerf=specular',hostname:'localhost'}}}";

function assertTlsVerificationEnabled(label, env = process.env) {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw Error(`${label}: NODE_TLS_REJECT_UNAUTHORIZED=0 is forbidden`);
  }
}

function withSystemCaNodeOptions(nodeOptions = '') {
  const normalized = String(nodeOptions || '').trim();
  if (/\B--use-system-ca\b/.test(normalized)) return normalized;
  return `${normalized} --use-system-ca`.trim();
}

function uniqueStagingRoot(parent = ROCKET_POST_READY_CONTROL_DEFAULTS.stagingParent) {
  const tag = createHash('sha256').update(`${Date.now()}-${process.pid}`).digest('hex').slice(0, 10);
  return join(parent, `rocket-post-ready-control-${tag}`);
}

async function treeBytes(root) {
  if (!existsSync(root)) return 0;
  const st = await lstat(root);
  if (st.isSymbolicLink()) return 0;
  if (!st.isDirectory()) return st.size;
  let total = 0;
  const { readdir } = await import('node:fs/promises');
  for (const entry of await readdir(root, { withFileTypes: true })) {
    total += await treeBytes(join(root, entry.name));
  }
  return total;
}

async function verifyProvenance(rhiRoot, archiveDir) {
  const provenance = JSON.parse(await readFile(join(archiveDir, 'source-provenance.json'), 'utf8'));
  if (!Array.isArray(provenance.files) || provenance.files.length !== 170) {
    throw Error(`Archive provenance pin count ${provenance.files?.length}; expected 170`);
  }
  const mismatches = [];
  for (const file of provenance.files) {
    const path = join(rhiRoot, file.relativePath.replaceAll('/', '\\'));
    if (!existsSync(path)) throw Error(`Provenance path missing: ${file.relativePath}`);
    const sha256 = sha256Hex(await readFile(path));
    if (sha256 !== file.sha256) mismatches.push(file.relativePath);
  }
  if (mismatches.length) throw Error(`Provenance SHA drift (${mismatches.length}): ${mismatches.slice(0, 3).join(', ')}`);
  return { count: provenance.files.length, sourceRoot: provenance.sourceRoot };
}

async function linkWebDepsNodeModules(webDepsRoot, stagingRoot) {
  const webNm = join(webDepsRoot, 'node_modules');
  if (!existsSync(webNm)) throw Error(`webDeps node_modules missing: ${webNm}`);
  const nm = join(stagingRoot, 'node_modules');
  if (existsSync(nm)) return;
  await symlink(webNm, nm, process.platform === 'win32' ? 'junction' : 'dir');
  for (const pkg of ['esbuild', 'pngjs', 'jsdom', 'jolt-physics']) {
    if (!existsSync(join(nm, pkg, 'package.json'))) {
      throw Error(`webDeps missing required package: ${pkg}`);
    }
  }
  if (process.platform === 'win32' && !existsSync(join(nm, '@esbuild', 'win32-x64', 'package.json'))) {
    throw Error('webDeps missing @esbuild/win32-x64');
  }
}

function buildHarnessEnv({ archiveDir, pipelineTimingFromArchive, transmissionProfileId }) {
  const input = JSON.parse(readFileSync(join(archiveDir, 'input-settings.json'), 'utf8'));
  const env = {
    AIR_ROCKET_PAIR_BOOTSTRAP: input.pairBootstrap ? '1' : '0',
    AIR_ROCKET_UI_LIGHTING: input.authoredUiLightingSubset ? '1' : '0',
    AIR_ROCKET_CAMERA_RESIDENCY: input.cameraResidency ? '1' : '0',
    AIR_ROCKET_POST_READY_WITNESS: '1',
    [ROCKET_POST_READY_WITNESS_TRANSMISSION_PROFILE_ENV]: transmissionProfileId,
  };
  if (pipelineTimingFromArchive) env.AIR_PIPELINE_TIMING = '1';
  if (input.authoredUiLightingSubset && input.cameraResidency && (input.pairBootstrap || input.viewSweep)) {
    env.AIR_ROCKET_VIEW_SWEEP = '1';
  } else if (input.viewSweep) {
    env.AIR_ROCKET_VIEW_SWEEP = '1';
  }
  return env;
}

export async function stageRocketPostReadyControl(options = {}) {
  assertTlsVerificationEnabled('stageRocketPostReadyControl');
  assertRocketPostReadyWitnessTimeoutOrdering();
  const cfg = {
    ...ROCKET_POST_READY_CONTROL_DEFAULTS,
    stagingRoot: options.stagingRoot || uniqueStagingRoot(options.stagingParent),
    ...options,
  };
  for (const key of ['toolsSource', 'archiveDir', 'rhiRoot', 'dawnModule', 'webDepsRoot']) {
    if (!existsSync(cfg[key])) throw Error(`Required path missing: ${key}=${cfg[key]}`);
  }
  await mkdir(cfg.stagingRoot, { recursive: true });
  const provenance = await verifyProvenance(cfg.rhiRoot, cfg.archiveDir);
  const reliefPath = join(cfg.archiveDir, 'global-relief.bin');
  const reliefSha = sha256Hex(await readFile(reliefPath));
  if (reliefSha !== cfg.globalReliefSha256) {
    throw Error(`global-relief.bin SHA mismatch (got ${reliefSha})`);
  }

  await linkHarnessSiblings(cfg.toolsSource, cfg.rhiRoot, cfg.stagingRoot);
  const toolsDir = join(cfg.stagingRoot, 'tools');
  const candidatesDir = join(toolsDir, 'candidates');
  await mkdir(candidatesDir, { recursive: true });
  await cp(join(cfg.toolsSource, 'tools'), toolsDir, { recursive: true, force: true });
  await copyFile(
    join(worktreeRoot, 'tools/candidates/rocket-post-ready-witness.mjs'),
    join(candidatesDir, 'rocket-post-ready-witness.mjs'),
  );
  await linkWebDepsNodeModules(cfg.webDepsRoot, cfg.stagingRoot);

  const pinnedHarness = await readFile(join(cfg.toolsSource, HARNESS_REL), 'utf8');
  const rhiPipelinesSource = await readFile(join(cfg.rhiRoot, 'rhi/webgpu-pro-pipelines.js'), 'utf8');
  const transmissionProfile = verifyNoPrimaryTransmissionProfileSources({
    harnessSource: pinnedHarness,
    rhiPipelinesSource,
  });
  let harness = applyRocketPostReadyWitness(
    pinnedHarness,
    transmissionProfile.id,
  );
  if (!harness.includes(PROFILING_QUERY_FROM)) {
    throw Error('Pinned harness profiling query anchor missing');
  }
  if (harness.includes('&gpuStagePerf=specular')) {
    throw Error('Harness already contains gpuStagePerf=specular before isolated patch');
  }
  harness = harness.replace(PROFILING_QUERY_FROM, PROFILING_QUERY_TO);
  const harnessPath = join(toolsDir, 'rocket-rhi-frame-gpu-post-ready.mjs');
  await writeFile(harnessPath, harness);

  const runDir = join(cfg.stagingRoot, 'run-baseline');
  const stagingBytes = await treeBytes(cfg.stagingRoot);
  if (stagingBytes > cfg.stagingCapBytes) {
    throw Error(`Staging cap exceeded: ${stagingBytes} > ${cfg.stagingCapBytes}`);
  }

  const pipelineTimingFromArchive = existsSync(join(cfg.archiveDir, 'compilation-timeline.json'));
  const receipt = {
    schema: 1,
    arm: 'control-baseline',
    stagingRoot: cfg.stagingRoot,
    stagingBytes,
    provenance,
    globalReliefSha256: reliefSha,
    harness: harnessPath,
    harnessPin: sha256Hex(pinnedHarness),
    harnessPatchedSha256: sha256Hex(harness),
    dawnModule: cfg.dawnModule,
    rhiRoot: cfg.rhiRoot,
    webDepsRoot: cfg.webDepsRoot,
    httpsOrigin: cfg.httpsOrigin,
    outputDir: runDir,
    transmissionProfile,
    env: buildHarnessEnv({
      archiveDir: cfg.archiveDir,
      pipelineTimingFromArchive,
      transmissionProfileId: transmissionProfile.id,
    }),
    launch: [
      '--use-system-ca',
      harnessPath,
      cfg.dawnModule,
      runDir,
      cfg.rhiRoot,
      cfg.httpsOrigin,
    ],
    tlsPolicy: 'node --use-system-ca with verification enabled; NODE_TLS_REJECT_UNAUTHORIZED=0 forbidden',
    scope: 'Headless run5-control baseline + post-ready witness; not browser FPS or candidate A/B',
    bootstrapBudget: {
      defaultPrepMs: ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS,
      witnessPrepMs: ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS,
      pairBootstrapOwnerDeadlineMs: ROCKET_PAIR_BOOTSTRAP_OWNER_DEADLINE_MS,
      witnessPairOwnerDeadlineMs: ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS,
      postReadyReservedMs: ROCKET_POST_READY_WITNESS_OWNER_RESERVED_MS,
      warmExclude: ROCKET_POST_READY_WITNESS_WARM_EXCLUDE,
      postReadySampleCount: ROCKET_POST_READY_WITNESS_SAMPLE_COUNT,
      stageSpawnTimeoutMs: ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS,
      workerSlotMs: ROCKET_POST_READY_WORKER_SLOT_MS,
      workerEvidenceReserveMs: ROCKET_POST_READY_WORKER_EVIDENCE_RESERVE_MS,
    },
  };
  await writeFile(join(cfg.stagingRoot, 'staging-receipt.json'), JSON.stringify(receipt, null, 2));
  return receipt;
}

function verifyWgslHashes(timelinePath, cfg) {
  if (!existsSync(timelinePath)) return { ok: false, reason: 'compilation-timeline.json missing' };
  const timeline = JSON.parse(readFileSync(timelinePath, 'utf8'));
  const hashes = new Set((timeline.events || []).map(e => e.sha256).filter(Boolean));
  const direct = [...hashes].find(h => h.startsWith(cfg.wgslDirectPrefix));
  const specular = [...hashes].find(h => h.startsWith(cfg.wgslSpecularPrefix));
  if (!direct || !specular) {
    return { ok: false, reason: 'Required WGSL module hashes absent', direct, specular, hashCount: hashes.size };
  }
  return { ok: true, direct, specular };
}

function verifyWitnessOutput(path, expectedProfileId = ROCKET_POST_READY_TRANSMISSION_PROFILE_NO_PRIMARY) {
  if (!existsSync(path)) return { ok: false, reason: 'pair-post-ready-witness.json missing' };
  let witness;
  try {
    witness = JSON.parse(readFileSync(path, 'utf8'));
    assertPostReadyWitnessTransmissionProfile(witness, expectedProfileId);
  } catch (error) {
    return { ok: false, reason: `transmission profile: ${error.message}` };
  }
  const rows = witness.raw;
  let passDiagnostics;
  try {
    passDiagnostics = assertPostReadyWitnessGpuSeries(rows, expectedProfileId);
  } catch (error) {
    passDiagnostics = Array.isArray(rows)
      ? computePostReadyGpuPassDiagnostics(rows, expectedProfileId)
      : undefined;
    return {
      ok: false,
      reason: error.message,
      passDiagnostics,
      sampleCount: rows?.length ?? 0,
      rawSeriesBytes: rows ? JSON.stringify(rows).length : 0,
    };
  }
  return {
    ok: true,
    sampleCount: rows.length,
    summary: witness.summary,
    passDiagnostics,
    transmissionProfileId: witness.transmissionProfile.id,
  };
}

function verifyReportTransmissionProfile(report) {
  const expectedId = report.transmissionProfile?.id;
  if (!expectedId) return { ok: false, reason: 'staging receipt missing transmissionProfile' };
  if (report.witness?.ok && report.witness.transmissionProfileId !== expectedId) {
    return { ok: false, reason: 'witness transmission profile id does not match receipt' };
  }
  const childProfile = report.env?.[ROCKET_POST_READY_WITNESS_TRANSMISSION_PROFILE_ENV];
  if (childProfile !== expectedId) {
    return { ok: false, reason: 'child env transmission profile does not match receipt' };
  }
  return { ok: true, id: expectedId };
}

export async function runRocketPostReadyControlBaseline(options = {}) {
  assertTlsVerificationEnabled('runRocketPostReadyControlBaseline');
  assertRocketPostReadyWitnessTimeoutOrdering();
  const cfg = { ...ROCKET_POST_READY_CONTROL_DEFAULTS, ...options };
  const receipt = await stageRocketPostReadyControl(cfg);
  const childEnv = {
    ...process.env,
    ...receipt.env,
    NODE_PATH: join(receipt.stagingRoot, 'node_modules'),
    NODE_OPTIONS: withSystemCaNodeOptions(process.env.NODE_OPTIONS),
  };
  assertTlsVerificationEnabled('childEnv', childEnv);
  const started = Date.now();
  const result = spawnSync(process.execPath, receipt.launch, {
    env: childEnv,
    cwd: dirname(receipt.harness),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS,
    windowsHide: true,
  });
  const profileCheck = verifyReportTransmissionProfile(receipt);
  const witness = verifyWitnessOutput(
    join(receipt.outputDir, 'probe', 'pair-post-ready-witness.json'),
    receipt.transmissionProfile?.id,
  );
  const wgsl = verifyWgslHashes(join(receipt.outputDir, 'probe', 'compilation-timeline.json'), cfg);
  const complete =
    result.status === 0
    && result.error == null
    && profileCheck.ok
    && witness.ok
    && wgsl.ok;
  const report = {
    ...receipt,
    runtime: {
      wallMs: Date.now() - started,
      status: result.status,
      signal: result.signal,
      stdoutTail: (result.stdout || '').slice(-4000),
      stderrTail: (result.stderr || '').slice(-4000),
      error: result.error?.message || null,
      stageSpawnTimedOut: result.error?.code === 'ETIMEDOUT',
    },
    acceptance: { complete, witnessSamples: witness.ok ? witness.sampleCount : 0 },
    transmissionProfile: receipt.transmissionProfile,
    profileCheck,
    witness,
    wgsl,
    owner: existsSync(join(receipt.outputDir, 'owner.json'))
      ? JSON.parse(await readFile(join(receipt.outputDir, 'owner.json'), 'utf8'))
      : null,
  };
  const reportPath = join(receipt.stagingRoot, 'baseline-report.json');
  report.cleanup = { cleaned: false, reason: 'disposable staging retained for coordinator review' };
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  if (!complete) {
    const blockers = [];
    if (result.status !== 0) blockers.push(`harness exit ${result.status}`);
    if (result.error) blockers.push(`spawn: ${result.error.message}`);
    if (!profileCheck.ok) blockers.push(`profile: ${profileCheck.reason}`);
    if (!witness.ok) blockers.push(`witness: ${witness.reason}`);
    if (!wgsl.ok) blockers.push(`wgsl: ${wgsl.reason}`);
    throw Error(blockers.join('; '));
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const run = process.argv.includes('--run');
  const task = run ? runRocketPostReadyControlBaseline() : stageRocketPostReadyControl();
  task.then(
    receipt => console.log(JSON.stringify({
      ok: run ? receipt.acceptance?.complete === true : true,
      ...(run ? {} : { staged: true }),
      stagingRoot: receipt.stagingRoot,
      receiptPath: join(receipt.stagingRoot, run ? 'baseline-report.json' : 'staging-receipt.json'),
    })),
  ).catch(error => {
    console.error(JSON.stringify({ ok: false, error: String(error?.stack || error) }));
    process.exitCode = 1;
  });
}