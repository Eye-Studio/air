import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {
  HARNESS_REVISION,
  FIXTURE_RELIEF_MODES,
  ROCKET_DRY_DIRECT_PARAMS,
  ROCKET_DRY_DIRECT_PARAMS_SCHEMA4,
  SCHEMA4_POINT_PAIR_MARKER,
  LINE_LIGHT_ACCUMULATION_BLOCK,
  COMPACT_LOCAL_SHADE_ASSIGNMENT,
  LOCAL_STAGE_FILE,
  DEFAULT_ARTIFACT_ROOT,
  splitShadeLocalLineBlock,
  splitCompactDirectLocalModules,
  buildRocketDirectLineSplitFixture,
  writeRocketDirectLineSplitArtifacts,
} from '../tools/rocket-direct-line-split-fixture.mjs';
import {
  COMPILE_HARNESS_REVISION,
  DEFAULT_COMPILE_OUTPUT_ROOT as COMPILE_ROOT,
  SOURCE_PATHS,
  createDirectLineCompileRequest,
  loadProDirectCompileContracts,
  parseArgs,
  requiredLimitsForLayoutEntries,
} from '../tools/rocket-direct-line-compile.mjs';

const { builder, ray, manifest, window } = await loadRayTransport('direct');
const fn = (code, name) => builder.functionRange(code, name).text;
const runtimeRay = manifest.createRuntimeRaySourceProvider(ray);
const graph = manifest.buildDirectTransportWGSL(runtimeRay, ROCKET_DRY_DIRECT_PARAMS);
const local = graph.files[LOCAL_STAGE_FILE];

test('harness revision and rocket dry params keep compact 16-byte local stage with line lighting', () => {
  assert.match(HARNESS_REVISION, /rocket-direct-line-split-fixture-v2-schema4-point-pair/);
  assert.equal(graph.manifest.bytesPerPixel, 16);
  assert.equal(graph.manifest.recordType, 'DirectCompactPixel');
  assert.equal(ROCKET_DRY_DIRECT_PARAMS.lineLighting, true);
  assert.equal(ROCKET_DRY_DIRECT_PARAMS.primaryWater, false);
  assert.match(local, /array<DirectCompactPixel>/);
});

test('schema4 point-pair mode pins reliefSourceCapability and embeds pair marker', async () => {
  assert.equal(ROCKET_DRY_DIRECT_PARAMS_SCHEMA4.reliefSourceCapability, 'point-pair-v3-v4');
  const fixture = await buildRocketDirectLineSplitFixture({ reliefMode: FIXTURE_RELIEF_MODES.schema4PointPair });
  assert.equal(fixture.reliefMode, FIXTURE_RELIEF_MODES.schema4PointPair);
  assert.equal(fixture.params.reliefSourceCapability, 'point-pair-v3-v4');
  assert.match(fixture.sourcePolicy.reliefPointSourceLimitation, /schema4 point-pair-v3-v4/);
  assert.ok(fixture.arms.A.wgsl.includes(SCHEMA4_POINT_PAIR_MARKER));
  const full = await buildRocketDirectLineSplitFixture();
  assert.doesNotMatch(full.arms.A.wgsl, new RegExp(SCHEMA4_POINT_PAIR_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('control local stage uses production shadeLocalInternal with exact line accumulation block', () => {
  const main = fn(local, 'directMain');
  const shade = fn(local, 'shadeLocalInternal');
  assert.match(main, /hit\.t < 0\.0 \|\| hit\.isRing > 0\.5/);
  assert.match(main, new RegExp(COMPACT_LOCAL_SHADE_ASSIGNMENT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(shade, /if \(hit\.emission > 0\.001\)/);
  assert.match(shade, /shadeLineLights\(/);
  assert.match(shade, /lineLightCol = lineLightCol \* 1\.8/);
  assert.ok(shade.includes(LINE_LIGHT_ACCUMULATION_BLOCK));
  const solarFile = graph.files['direct-solar-lighting.wgsl'];
  assert.doesNotMatch(fn(solarFile, 'shadeSolarInternal'), /shadeLineLights/);
});

test('structural split removes one line block and appends line-only stage in original order', () => {
  const split = splitCompactDirectLocalModules(local, builder);
  assert.equal(split.control, local);
  const baseShade = fn(split.baseLocal, 'shadeLocalInternal');
  assert.doesNotMatch(baseShade, /shadeLineLights/);
  assert.ok(!baseShade.includes(LINE_LIGHT_ACCUMULATION_BLOCK.trim()));
  assert.match(split.baseLocal, /fn shadeLocalInternal\(/);
  assert.doesNotMatch(split.lineLocal, /fn shadeLocalInternal\(/);
  assert.doesNotMatch(split.lineLocal, /fn directLightLeaf\(/);
  assert.doesNotMatch(split.lineLocal, /fn directStageLight\(/);
  assert.match(split.lineLocal, /fn shadeDirectLineLightContribution\(/);
  const lineMain = fn(split.lineLocal, 'directMain');
  assert.match(lineMain, /hit\.t < 0\.0 \|\| hit\.isRing > 0\.5/);
  assert.match(lineMain, /if \(hit\.emission > 0\.001\) \{ return; \}/);
  assert.match(lineMain, /directStageRecords\[recordIndex\]\.color = directStageRecords\[recordIndex\]\.color \+ shadeDirectLineLightContribution/);
  assert.doesNotMatch(lineMain, /shadeLocalInternal\(/);
  const contribution = fn(split.lineLocal, 'shadeDirectLineLightContribution');
  assert.match(contribution, /shadeLineLights\(pos, hit\.normal, hit\.color, allowMainShadows\)/);
  assert.match(contribution, /lineLightCol \* 1\.8/);
});

test('splitShadeLocalLineBlock fail-closes on boundary drift', () => {
  const shade = fn(local, 'shadeLocalInternal');
  assert.doesNotThrow(() => splitShadeLocalLineBlock(shade));
  assert.throws(() => splitShadeLocalLineBlock(shade.replace('1.8', '1.81')), /boundary drifted/);
});

test('fixture packages runtime-assembled arms, sizes, timing guide and relief limitation', async () => {
  const fixture = await buildRocketDirectLineSplitFixture();
  assert.equal(fixture.harnessRevision, HARNESS_REVISION);
  assert.equal(fixture.recordLayout.bytesPerPixel, 16);
  assert.match(fixture.sourcePolicy.directAssembly, /createRuntimeRaySourceProvider/);
  assert.match(fixture.sourcePolicy.lineLightingWGSL, /not split-lighting-fixture synthetic/);
  assert.match(fixture.sourcePolicy.reliefPointSourceLimitation, /Full globalRelief/);
  assert.ok(fixture.arms.A.bytes > 0);
  assert.ok(fixture.arms.B.combinedBytes >= fixture.arms.B.line.bytes);
  assert.ok(fixture.arms.B.base.bytes > 0 && fixture.arms.B.line.bytes > 0);
  assert.match(fixture.pipelineTimingGuide.armA, /createComputePipelineAsync/);
  assert.match(fixture.pipelineTimingGuide.armB, /sum the two/);
  assert.equal(
    fixture.shaderSizes.armB.base.bytes + fixture.shaderSizes.armB.line.bytes,
    fixture.arms.B.combinedBytes,
  );
});

test('artifact writer lands WGSL arms and report on D:', async () => {
  const root = join(DEFAULT_ARTIFACT_ROOT, '_node-test-write');
  const fixture = await buildRocketDirectLineSplitFixture();
  await writeRocketDirectLineSplitArtifacts(fixture, root);
  const report = JSON.parse(await readFile(join(root, 'report.json'), 'utf8'));
  assert.equal(report.harnessRevision, HARNESS_REVISION);
  assert.equal(await readFile(join(root, 'arm-a-direct-lighting.wgsl'), 'utf8'), fixture.arms.A.wgsl);
  assert.equal(
    await readFile(join(root, 'arm-b-base-direct-lighting.wgsl'), 'utf8'),
    fixture.arms.B.base.wgsl,
  );
  assert.equal(
    await readFile(join(root, 'arm-b-line-direct-line-lighting.wgsl'), 'utf8'),
    fixture.arms.B.line.wgsl,
  );
});

test('selected modules retain directMain entry and line-light support symbols', async () => {
  const fixture = await buildRocketDirectLineSplitFixture();
  for (const wgsl of [fixture.arms.A.wgsl, fixture.arms.B.base.wgsl, fixture.arms.B.line.wgsl]) {
    assert.match(wgsl, /@compute @workgroup_size\(8, 8\)\s*fn directMain/);
  }
  assert.match(fixture.arms.A.wgsl, /fn shadeLocalInternal\(/);
  assert.match(fixture.arms.A.wgsl, /fn shadeLineLights\(/);
  assert.match(fixture.arms.B.line.wgsl, /fn lineLightIrradiance\(/);
  assert.doesNotMatch(fixture.arms.B.base.wgsl, /fn shadeDirectLineLightContribution\(/);
  const selected = window.EngineWgslModuleSelector.selectStageModuleSource;
  assert.equal(selected(fixture.arms.A.wgsl, 'directMain'), fixture.arms.A.wgsl);
});

test('compile request uses production direct shade layout grouping without dispatch', async () => {
  const { contracts } = await loadProDirectCompileContracts();
  assert.equal(JSON.stringify(contracts.bindings.shade), '[0,1,2,3,4]');
  assert.equal(contracts.layouts.shade.length, 5);
  const reqA = await createDirectLineCompileRequest({ arm: 'A' });
  assert.equal(reqA.harnessRevision, COMPILE_HARNESS_REVISION);
  assert.equal(reqA.layoutKey, 'shade');
  assert.equal(reqA.passLayoutDirect, 'shade');
  assert.equal(reqA.dispatch, false);
  assert.equal(JSON.stringify(reqA.bindGroups[0].entries), JSON.stringify(contracts.sceneLayout));
  assert.equal(JSON.stringify(reqA.bindGroups[1].entries), JSON.stringify(contracts.layouts.shade));
  assert.equal(reqA.stages.length, 1);
  const reqB = await createDirectLineCompileRequest({
    arm: 'B',
    reliefMode: FIXTURE_RELIEF_MODES.schema4PointPair,
  });
  assert.equal(reqB.stages.length, 2);
  assert.equal(reqB.reliefMode, FIXTURE_RELIEF_MODES.schema4PointPair);
  assert.ok(reqB.shaderBytes > reqA.shaderBytes);
  assert.ok(requiredLimitsForLayoutEntries(contracts.layouts.shade).maxStorageTexturesPerShaderStage >= 5);
});

test('default artifact roots stay on D: drive', () => {
  assert.match(DEFAULT_ARTIFACT_ROOT, /^D:\//);
  assert.match(COMPILE_ROOT, /^D:\//);
});

test('compile runner parseArgs and source contracts fail closed without spawning GPU in tests', async () => {
  const source = await readFile(new URL('../tools/rocket-direct-line-compile.mjs', import.meta.url), 'utf8');
  for (const needle of ['--gpu-child', 'driverCacheCleared: false', 'compileOnly: true',
    'getProResourceContracts', 'pipelineMsSum', 'SIGKILL', 'createPipelineLayout'])
    assert.ok(source.includes(needle), needle);
  assert.ok(!/clear.*cache/i.test(source), 'must not clear driver caches');
  assert.deepEqual(SOURCE_PATHS.length, 5);
  await assert.rejects(async () => parseArgs(['rel.mjs', 'D:/out', 'd3d12', 'A']), /Absolute Dawn/);
  const parsed = parseArgs(['D:/mods/webgpu/index.js', 'D:/AirBmngSeamQA/out', 'd3d12', 'B',
    '--relief-mode', FIXTURE_RELIEF_MODES.schema4PointPair, '--write-report']);
  assert.equal(parsed.arm, 'B');
  assert.equal(parsed.reliefMode, FIXTURE_RELIEF_MODES.schema4PointPair);
  assert.equal(parsed.writeReport, true);
});