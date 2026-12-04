import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export const HARNESS_REVISION = 'rocket-direct-line-split-fixture-v2-schema4-point-pair';
export const DEFAULT_ARTIFACT_ROOT = 'D:/AirBmngSeamQA/rocket-direct-line-split-20261204';
export const LOCAL_STAGE_FILE = 'direct-lighting.wgsl';
export const LINE_SPLIT_STAGE_FILE = 'direct-line-lighting.wgsl';
export const SCHEMA4_POINT_PAIR_MARKER = '// pointPairReliefSource:v3-v4-parent1';

export const FIXTURE_RELIEF_MODES = Object.freeze({
  full: 'full-global-relief',
  schema4PointPair: 'schema4-point-pair-v3-v4',
});

/** Dry Rocket Pro Direct graph: compact 16 B record, line lighting on, no water/clouds. */
export const ROCKET_DRY_DIRECT_PARAMS = Object.freeze({
  maxSpheres: 32,
  worldGeometry: true,
  orbitalGeometry: false,
  primaryWater: false,
  lineLighting: true,
  globalRelief: true,
  cloudTransport: false,
  primarySkyDeferred: false,
  pruneStageFunctions: false,
});

/** Explicit schema4 Copernicus point-pair relief specialization for compile-isolation A/B. */
export const ROCKET_DRY_DIRECT_PARAMS_SCHEMA4 = Object.freeze({
  ...ROCKET_DRY_DIRECT_PARAMS,
  reliefSourceCapability: 'point-pair-v3-v4',
});

export const LINE_LIGHT_ACCUMULATION_BLOCK = `  if (lineLightCount() > 0) {
    var lineLightCol = shadeLineLights(pos, hit.normal, hit.color, allowMainShadows);
    if (hit.isCharacter > 0.5) {
      lineLightCol = lineLightCol * 1.8;
    }
    outCol = outCol + lineLightCol;
  }
`;

export const COMPACT_LOCAL_SHADE_ASSIGNMENT =
  '  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);';

export const SCOPE =
  'Isolated shader-compile A/B for dry Rocket compact Direct local lighting only. Arm A is the production-assembled direct-lighting stage; arm B is base local without the in-shade line accumulation block plus a second stage that adds the same line contribution to the existing DirectCompactPixel.color in original order. No GPU dispatch, no image gate.';

export function resolveFixtureDirectParams(reliefMode = FIXTURE_RELIEF_MODES.full) {
  if (reliefMode === FIXTURE_RELIEF_MODES.full) return { ...ROCKET_DRY_DIRECT_PARAMS };
  if (reliefMode === FIXTURE_RELIEF_MODES.schema4PointPair) return { ...ROCKET_DRY_DIRECT_PARAMS_SCHEMA4 };
  throw new TypeError(`Unknown fixture relief mode: ${reliefMode}`);
}

export function splitShadeLocalLineBlock(shadeLocalText) {
  if (shadeLocalText.split(LINE_LIGHT_ACCUMULATION_BLOCK).length !== 2) {
    throw new Error('shadeLocalInternal line-light accumulation boundary drifted');
  }
  const shadeLocalBase = shadeLocalText.replace(LINE_LIGHT_ACCUMULATION_BLOCK, '');
  const lineContributionFn = `fn shadeDirectLineLightContribution(pos: vec3f, hit: Hit, allowMainShadows: f32) -> vec3f {
  if (lineLightCount() <= 0) { return vec3f(0.0); }
  var lineLightCol = shadeLineLights(pos, hit.normal, hit.color, allowMainShadows);
  if (hit.isCharacter > 0.5) {
    lineLightCol = lineLightCol * 1.8;
  }
  return lineLightCol;
}`;
  return { shadeLocalBase, lineContributionFn };
}

function stripFunction(source, builder, name) {
  const prev = builder.functionRange(source, name).text;
  if (source.split(prev).length !== 2) throw new Error(`${name} occurrence drifted`);
  return source.replace(prev, '');
}

export function splitCompactDirectLocalModules(localSource, builder) {
  const shadeText = builder.functionRange(localSource, 'shadeLocalInternal').text;
  const { shadeLocalBase, lineContributionFn } = splitShadeLocalLineBlock(shadeText);
  const replaceFn = (source, name, next) => {
    const prev = builder.functionRange(source, name).text;
    if (source.split(prev).length !== 2) throw new Error(`${name} occurrence drifted`);
    return source.replace(prev, next);
  };
  const control = localSource;
  const baseLocal = replaceFn(localSource, 'shadeLocalInternal', shadeLocalBase);
  const lineAssign = `  if (hit.emission > 0.001) { return; }
  let pos = camPos + rd * hit.t;
  directStageRecords[recordIndex].color = directStageRecords[recordIndex].color + shadeDirectLineLightContribution(pos, hit, 1.0);`;
  const lineMain = builder.functionRange(localSource, 'directMain').text.replace(COMPACT_LOCAL_SHADE_ASSIGNMENT, lineAssign);
  let lineLocal = replaceFn(
    localSource.replace(shadeText, `${lineContributionFn}\n`),
    'directMain',
    lineMain,
  );
  for (const dead of ['directLightLeaf', 'directStageLight']) {
    if (lineLocal.includes(`fn ${dead}(`)) {
      lineLocal = stripFunction(lineLocal, builder, dead);
    }
  }
  return {
    control,
    baseLocal,
    lineLocal,
    shadeLocalBase,
    lineContributionFn,
  };
}

function moduleSize(wgsl) {
  return { bytes: Buffer.byteLength(wgsl, 'utf8'), chars: wgsl.length };
}

export function pipelineTimingGuide(sizes) {
  return {
    armA: [
      'Bracket performance.now() around device.createShaderModule({ code: armA.wgsl, label: "rocket-direct-line-split-A" })',
      'and await device.createComputePipelineAsync({ layout: productionDirectLayout, compute: { module, entryPoint: "directMain" } }).',
    ].join(' '),
    armB: [
      'Run the same bracket separately for armB.base.wgsl (label rocket-direct-line-split-B-base) and armB.line.wgsl (label rocket-direct-line-split-B-line);',
      'sum the two pipeline-creation intervals.',
    ].join(' '),
    compare: `Expect armA ~= one stage; armB ~= ${sizes.armB.base.bytes} + ${sizes.armB.line.bytes} bytes vs armA ${sizes.armA.bytes} bytes before timing.`,
    note: 'Shader module creation is inside the bracket; record shaderSizes from the fixture report. Not GPU execution or visual acceptance.',
  };
}

export async function buildRocketDirectLineSplitFixture(options = {}) {
  const reliefMode = options.reliefMode ?? FIXTURE_RELIEF_MODES.full;
  const params = resolveFixtureDirectParams(reliefMode);
  const { builder, ray, manifest, window } = await loadRayTransport('direct');
  const runtimeRay = manifest.createRuntimeRaySourceProvider(ray);
  const rawGraph = manifest.buildDirectTransportWGSL(ray, params);
  const runtimeGraph = manifest.buildDirectTransportWGSL(runtimeRay, params);
  const localRaw = rawGraph.files[LOCAL_STAGE_FILE];
  const localRuntime = runtimeGraph.files[LOCAL_STAGE_FILE];
  if (typeof localRaw !== 'string' || typeof localRuntime !== 'string') {
    throw new Error('Expected compact direct-lighting stage in Rocket dry graph');
  }
  const select = window.EngineWgslModuleSelector.selectStageModuleSource;
  const controlSelected = select(localRuntime, 'directMain');
  const split = splitCompactDirectLocalModules(localRuntime, builder);
  const baseSelected = select(split.baseLocal, 'directMain');
  const lineSelected = select(split.lineLocal, 'directMain');
  const sizes = {
    armA: moduleSize(controlSelected),
    armB: { base: moduleSize(baseSelected), line: moduleSize(lineSelected) },
    raw: {
      control: moduleSize(localRuntime),
      rawProviderDeltaBytes: localRuntime.length - localRaw.length,
    },
  };
  const reliefPolicy =
    reliefMode === FIXTURE_RELIEF_MODES.schema4PointPair
      ? 'Explicit schema4 point-pair-v3-v4 via reliefSourceCapability on dry Rocket Direct graph (compile isolation, not runtime promotion).'
      : 'Full globalRelief world graph without reliefSourceCapability pin (legacy compile baseline).';
  return {
    harnessRevision: HARNESS_REVISION,
    reliefMode,
    scope: SCOPE,
    params: { ...params },
    recordLayout: {
      type: runtimeGraph.manifest.recordType,
      bytesPerPixel: runtimeGraph.manifest.bytesPerPixel,
    },
    sourcePolicy: {
      directAssembly: 'EngineRayPassManifest.buildDirectTransportWGSL(createRuntimeRaySourceProvider(ray), params)',
      lineLightingWGSL: 'createRayLineLightShadingWGSL(lineLighting:true) in direct pass chunks (not split-lighting-fixture synthetic stub)',
      runtimeProviderDeltaBytes: sizes.raw.rawProviderDeltaBytes,
      reliefPointSourceLimitation: reliefPolicy,
      schema4PointPairMarker: reliefMode === FIXTURE_RELIEF_MODES.schema4PointPair ? SCHEMA4_POINT_PAIR_MARKER : null,
    },
    arms: {
      A: {
        id: 'compact-local-control',
        stage: LOCAL_STAGE_FILE,
        wgsl: controlSelected,
        ...sizes.armA,
      },
      B: {
        id: 'compact-local-line-split',
        base: { stage: LOCAL_STAGE_FILE, wgsl: baseSelected, ...sizes.armB.base },
        line: { stage: LINE_SPLIT_STAGE_FILE, wgsl: lineSelected, ...sizes.armB.line },
        combinedBytes: sizes.armB.base.bytes + sizes.armB.line.bytes,
      },
    },
    shaderSizes: sizes,
    pipelineTimingGuide: pipelineTimingGuide(sizes),
    contracts: {
      shadeAssignment: COMPACT_LOCAL_SHADE_ASSIGNMENT,
      lineBlock: LINE_LIGHT_ACCUMULATION_BLOCK,
      shadowFlags: '1.0, 1.0',
      missRingGuard: 'if (hit.t < 0.0 || hit.isRing > 0.5) { return; }',
      lineArmDeadCodeStrip: ['directLightLeaf', 'directStageLight'],
    },
  };
}

export async function writeRocketDirectLineSplitArtifacts(fixture, root = DEFAULT_ARTIFACT_ROOT) {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'report.json'), `${JSON.stringify(fixture, null, 2)}\n`);
  await writeFile(join(root, 'arm-a-direct-lighting.wgsl'), fixture.arms.A.wgsl);
  await writeFile(join(root, 'arm-b-base-direct-lighting.wgsl'), fixture.arms.B.base.wgsl);
  await writeFile(join(root, 'arm-b-line-direct-line-lighting.wgsl'), fixture.arms.B.line.wgsl);
  return root;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const root = process.argv[2] ?? DEFAULT_ARTIFACT_ROOT;
  const reliefMode = process.argv[3] ?? FIXTURE_RELIEF_MODES.full;
  const fixture = await buildRocketDirectLineSplitFixture({ reliefMode });
  await writeRocketDirectLineSplitArtifacts(fixture, root);
  process.stdout.write(`${root}\n`);
}