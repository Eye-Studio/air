import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, basename, dirname, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const sourceFiles = ['tools/aperture-frame-gpu.mjs', 'tools/aperture-frame-reference.mjs',
  'tools/helpers/aperture-frame-fixture.mjs', 'engine/render/aperture-samples.mjs',
  'rhi/webgpu-aperture-integration-owner.mjs', 'shaders/webgpu/ray-aperture-integration.js',
  'shaders/webgpu/ray-primary-entry.js', 'shaders/webgpu/ray-pro-gbuffer.js',
  'shaders/webgpu/ray-direct-transport-builder.js'];
const pixelSources = ['tools/aperture-pixel-frame-gpu.mjs', 'tools/helpers/aperture-pixel-fixture.mjs',
  'engine/render/aperture-pixel-samples.mjs', 'shaders/webgpu/ray-aperture-pixel-sampling.js',
  'shaders/webgpu/aperture-pixel-transport.mjs', 'rhi/webgpu-aperture-integration-owner.mjs',
  'native/tools/export-aperture-pixel.mjs', 'tools/dof-occlusion-reference.mjs',
  'tools/aperture-frame-reference.mjs', 'shaders/webgpu/ray-pro-gbuffer.js',
  'shaders/webgpu/ray-direct-transport-builder.js'];
const lensSources = ['tools/aperture-lens-state-gpu.mjs', 'tools/helpers/aperture-indirect-fixture.mjs',
  'shaders/webgpu/aperture-lens-state.mjs', 'shaders/webgpu/aperture-lens-effects.mjs',
  'engine/render/aperture-lens-state-plan.mjs', 'native/tools/export-aperture-lens-state.mjs',
  'native/tools/export-aperture-direct.mjs', 'engine/render/aperture-pixel-samples.mjs',
  'shaders/webgpu/aperture-pixel-transport.mjs', 'shaders/webgpu/ray-aperture-pixel-sampling.js',
  'shaders/webgpu/ray-pro-gbuffer.js', 'shaders/webgpu/ray-box-materials.js',
  'shaders/webgpu/ray-direct-transport-builder.js', 'tools/helpers/aperture-pixel-fixture.mjs',
  'tools/dof-occlusion-reference.mjs', 'tools/aperture-frame-reference.mjs'];
const specularSources = ['tools/aperture-specular-gpu.mjs', 'tools/helpers/aperture-specular-fixture.mjs',
  'shaders/webgpu/aperture-lens-specular.mjs', 'native/tools/export-aperture-specular.mjs',
  'native/tools/export-aperture-direct.mjs', 'engine/render/aperture-lens-state-plan.mjs',
  'shaders/webgpu/aperture-lens-state.mjs', 'shaders/webgpu/ray-specular-transport-builder.js',
  'shaders/webgpu/ray-lighting-stage-builder.js', 'shaders/webgpu/ray-pro-effects-reflect.js',
  'shaders/webgpu/ray-header.js', 'tools/helpers/aperture-pixel-fixture.mjs',
  'tools/dof-occlusion-reference.mjs', 'tools/aperture-frame-reference.mjs'];
const sha = b => createHash('sha256').update(b).digest('hex');
const glossySources = [...specularSources, 'tools/aperture-glossy-gpu.mjs',
  'tools/helpers/aperture-glossy-fixture.mjs', 'shaders/webgpu/glossy-dry-compact.mjs',
  'shaders/webgpu/aperture-lens-glossy.mjs', 'shaders/webgpu/optical-stage-camera.mjs',
  'shaders/webgpu/ray-glossy-transport-builder.js', 'native/tools/export-aperture-glossy.mjs'];
const glassSources = [...lensSources, 'tools/aperture-glass-gpu.mjs',
  'tools/helpers/aperture-glass-fixture.mjs', 'tools/helpers/glass-cpu-camera-reference.mjs',
  'shaders/webgpu/aperture-lens-glass.mjs', 'shaders/webgpu/optical-stage-camera.mjs',
  'shaders/webgpu/ray-glass-transport-builder.js', 'shaders/webgpu/ray-lighting-stage-builder.js',
  'shaders/webgpu/ray-shading.js', 'native/tools/export-aperture-glass.mjs'];
const characterSources = ['tools/character-bvh-visibility-gpu.mjs',
  'tools/helpers/character-visibility-reference.mjs', 'tools/helpers/character-optical-primary-fixture.mjs',
  'shaders/webgpu/character-bvh-visibility.mjs', 'shaders/webgpu/ray-character.js',
  'engine/character/shadow-bvh.mjs', 'engine/character/skinning.mjs', 'engine/character/prepare-model.mjs',
  'engine/character/material-textures.json', 'shaders/webgpu/ray-header.js', 'shaders/webgpu/ray-scene.js',
  'shaders/webgpu/ray-pro-gbuffer.js', 'shaders/webgpu/aperture-pixel-transport.mjs',
  'shaders/webgpu/aperture-lens-state.mjs', 'engine/render/aperture-pixel-samples.mjs',
  'tools/dof-occlusion-reference.mjs', 'tools/aperture-frame-reference.mjs', 'native/tools/export-character-visibility.mjs'];
const transportSources = [...specularSources, 'tools/aperture-transport-frame-gpu.mjs', 'tools/aperture-transport-batch-gpu.mjs',
  'rhi/webgpu-aperture-transport.mjs', 'rhi/webgpu-aperture-integration-owner.mjs',
  'shaders/webgpu/aperture-transport-graph.mjs', 'shaders/webgpu/aperture-primary-tile.mjs',
  'shaders/webgpu/ray-primary-gbuffer.mjs',
  'shaders/webgpu/aperture-lens-glossy.mjs', 'shaders/webgpu/glossy-dry-compact.mjs',
  'shaders/webgpu/optical-stage-camera.mjs', 'shaders/webgpu/character-bvh-visibility.mjs',
  'tools/helpers/character-visibility-reference.mjs', 'native/tools/export-aperture-transport.mjs'];
const motionSources = [...characterSources, 'engine/character/previous-geometry.mjs',
  'engine/render/optical-motion-frame.mjs', 'shaders/webgpu/aperture-primary-tile.mjs',
  'shaders/webgpu/optical-primary-motion.mjs', 'shaders/webgpu/optical-focus-motion.mjs',
  'tools/optical-motion-reference.mjs', 'tools/optical-primary-motion-gpu.mjs',
  'tools/optical-focus-motion-gpu.mjs', 'native/tools/export-optical-motion.mjs'];
const temporalSources = ['shaders/webgpu/optical-temporal-resolve.mjs',
  'engine/render/optical-temporal-settings.mjs', 'tools/optical-temporal-reference.mjs',
  'tools/optical-temporal-gpu.mjs', 'native/tools/export-optical-temporal.mjs'];
const centralGuideSources = [...motionSources, 'shaders/webgpu/optical-central-guide.mjs',
  'shaders/webgpu/optical-guide-normal.mjs',
  'tools/optical-central-guide-gpu.mjs', 'tools/helpers/central-guide-temporal-replay.mjs',
  'shaders/webgpu/optical-temporal-resolve.mjs', 'engine/render/optical-temporal-settings.mjs',
  'native/tools/export-optical-central-guide.mjs'];
const temporalOwnerSources = ['rhi/webgpu-optical-temporal-owner.mjs',
  'shaders/webgpu/optical-temporal-sparse.mjs',
  'shaders/webgpu/optical-temporal-borrowed-guides.mjs',
  'engine/render/optical-temporal-frame.mjs', 'engine/render/optical-temporal-settings.mjs',
  'shaders/webgpu/optical-temporal-resolve.mjs', 'tools/optical-temporal-owner-gpu.mjs',
  'native/tools/export-optical-temporal.mjs'];
const opticalSupportSources = ['engine/render/optical-reactive-plan.mjs',
  'engine/render/optical-shadow-height-hull.mjs',
  'engine/render/optical-shadow-domain.mjs',
  'shaders/webgpu/optical-reactive-support.mjs', 'shaders/webgpu/ray-dof-reactive.js',
  'rhi/webgpu-optical-reactive.mjs', 'rhi/webgpu-optical-temporal-owner.mjs',
  'shaders/webgpu/optical-temporal-resolve.mjs', 'engine/render/optical-temporal-frame.mjs',
  'engine/render/optical-temporal-settings.mjs', 'tools/optical-reactive-support-gpu.mjs',
  'native/tools/export-optical-reactive-support.mjs', 'tools/dawn-runtime-owner.mjs'];
const opticalLiveSources = [...new Set([...opticalSupportSources, ...temporalOwnerSources,
  'engine/character/previous-geometry.mjs',
  'rhi/webgpu-optical-character-inputs.mjs', 'tools/optical-character-inputs-gpu.mjs',
  'shaders/webgpu/optical-temporal-sparse.mjs', 'engine/render/optical-physical-demand.mjs', 'tools/optical-sparse-gpu.mjs',
  'shaders/webgpu/optical-reactive-steps.mjs', 'engine/render/optical-dilation-plan.mjs',
  ...transportSources, 'engine/render/optical-live-plan.mjs',
  'rhi/webgpu-optical-camera-graph.mjs', 'shaders/webgpu/optical-static-correspondence.mjs',
  'shaders/webgpu/optical-temporal-borrowed-guides.mjs',
  'shaders/webgpu/optical-central-guide.mjs', 'shaders/webgpu/optical-primary-motion.mjs',
  'shaders/webgpu/optical-guide-normal.mjs', 'tools/optical-live-graph-gpu.mjs',
  'tools/verify-optical-live-readbacks.mjs'])];
const characterInputSources = ['rhi/webgpu-optical-character-inputs.mjs', 'engine/character/previous-geometry.mjs',
  'engine/render/optical-motion-frame.mjs', 'tools/optical-character-inputs-gpu.mjs', 'tools/dawn-runtime-owner.mjs'];
const opticalLineSources = [...new Set([...opticalLiveSources, 'tools/optical-line-transport-gpu.mjs',
  'tools/dof-occlusion-reference.mjs', 'shaders/webgpu/ray-line-lights.js', 'shaders/webgpu/ray-scene.js', 'shaders/webgpu/ray-shading.js'])];
const opticalPresentationSources = [...new Set([...opticalLiveSources,
  'shaders/webgpu/optical-presentation.mjs', 'rhi/webgpu-optical-presentation.mjs',
  'tools/optical-presentation-gpu.mjs', 'shaders/webgpu/ray-finish-fast-entry.js',
  'shaders/webgpu/ray-finish-tone.js', 'shaders/webgpu/ray-pass-manifest.js'])];
const opticalGameSources = [...new Set([...opticalPresentationSources, 'env/browser/optical-game.mjs',
  'engine/render/optical-scene-support.mjs', 'engine/character/optical-pose-history.mjs',
  'rhi/webgpu-optical-view.mjs', 'tools/optical-game-gpu.mjs',
  'tools/helpers/optical-lab-fixture.mjs', 'tools/helpers/character-visibility-reference.mjs',
  'tools/helpers/optical-pass-profiler.mjs',
  'native/tools/export-lab-scene.mjs', 'native/tools/export-planet-scene.mjs',
  'engine/scene-lab-room.js', 'engine/world.js', 'engine/player.js',
  'engine/character/shadow-bvh.mjs', 'engine/character/prepare-model.mjs', 'engine/character/skinning.mjs'])];
const hiddenBackgroundSources = ['tools/dof-hidden-character-gpu.mjs', 'tools/helpers/optical-lab-motion-host.mjs',
  'tools/helpers/optical-lab-motion-frames.mjs', 'tools/helpers/optical-evidence-reader.mjs',
  'shaders/webgpu/character-background-primary.mjs', 'engine/render/character-background-plan.mjs',
  'rhi/webgpu-aperture-transport.mjs', 'rhi/gpu-buffer-retirement.mjs',
  'rhi/webgpu-optical-character-inputs.mjs', 'engine/character/optical-pose-history.mjs',
  'engine/character/previous-geometry.mjs', 'engine/character/shadow-bvh.mjs',
  'shaders/webgpu/aperture-transport-graph.mjs', 'shaders/webgpu/aperture-lens-state.mjs',
  'shaders/webgpu/character-bvh-visibility.mjs', 'shaders/webgpu/optical-central-guide.mjs'];
const sourcesByMode = { frame: sourceFiles, pixel: pixelSources, lens: lensSources,
  specular: specularSources, glossy: glossySources, glass: glassSources, character: characterSources,
  transport: transportSources, 'optical-motion': motionSources, temporal: temporalSources,
  'central-guide': centralGuideSources, 'temporal-owner': temporalOwnerSources,
  'optical-support': opticalSupportSources, 'optical-live': opticalLiveSources,
  'optical-sparse': opticalLiveSources, 'character-inputs': characterInputSources,
  'optical-line': opticalLineSources, 'optical-presentation': opticalPresentationSources, 'optical-game': opticalGameSources,
  'hidden-background': hiddenBackgroundSources };

export async function pack([input, output, mode = 'frame', native, priorRun, sharedArchive]) {
  assert.ok(isAbsolute(input) && isAbsolute(output));
  assert.ok(Object.hasOwn(sourcesByMode, mode));
  if (native) assert.ok(['lens', 'specular', 'glossy', 'glass', 'character', 'transport', 'optical-motion', 'temporal', 'central-guide', 'temporal-owner', 'optical-support'].includes(mode) && isAbsolute(native));
  if (priorRun) assert.ok(['transport', 'optical-motion', 'optical-game'].includes(mode) && isAbsolute(priorRun));
  let sharedIndex;
  if (sharedArchive) {
    assert.ok(['optical-live', 'optical-sparse', 'optical-line', 'optical-presentation', 'optical-game', 'temporal-owner', 'hidden-background'].includes(mode) && isAbsolute(sharedArchive));
    assert.equal(dirname(sharedArchive), dirname(output), 'Shared evidence must be a sibling archive');
    assert.notEqual(sharedArchive, output);
    sharedIndex = JSON.parse(await readFile(join(sharedArchive, 'index.json')));
    if (mode === 'optical-game' || mode === 'hidden-background') assert.ok(['optical-game', 'optical-live'].includes(sharedIndex.mode));
    else assert.equal(sharedIndex.mode, mode === 'optical-presentation' ? 'optical-line' : ['optical-sparse', 'optical-line'].includes(mode) ? 'optical-live' : mode);
  }
  const reportBytes = await readFile(join(input, 'report.json')), report = JSON.parse(reportBytes);
  assert.equal(report.executionPassed, true); assert.equal(report.ordinaryAccepted, false);
  if (mode === 'hidden-background') {
    assert.ok(!native && !priorRun); assert.deepEqual(report.errors, []);
    assert.equal(report.width, 512); assert.equal(report.height, 320);
    assert.deepEqual(report.records.map(r => r.frame), [16, 32, 48, 64]);
    assert.equal(report.backgroundAfter.recordBytes, 0); assert.equal(report.hostAfter.resources, 0);
    assert.equal(report.hostAfter.inputs.bytes, 0);
    assert.ok(report.records.some(r => r.lightingWitnesses > 0));
    for (const r of report.records) {
      assert.equal(r.policy.admitted, true); assert.ok(r.characterPixels > 0 && r.characterPixels === r.changedVisibility);
      assert.ok(r.demandedTiles > 0 && r.demandedTiles < 2560);
      assert.deepEqual(r.cohorts.map(c => c.label), ['sparse-before', 'dense', 'sparse-after']);
      for (const c of r.cohorts) { assert.equal(c.warmups, 4); assert.equal(c.milliseconds.length, 12); }
    }
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'optical-live') {
    assert.ok(!native && !priorRun);
    const { verifyOpticalLiveReadbacks } = await import('./verify-optical-live-readbacks.mjs');
    await verifyOpticalLiveReadbacks(input);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'optical-game') {
    assert.ok(!native); assert.deepEqual(report.errors, []);
    if (priorRun) assert.equal(report.scenario, 'lab-profile');
    assert.ok((report.width === 96 && report.height === 64) || (report.width === 512 && report.height === 320));
    assert.equal(report.frames, 64); assert.equal(report.records.length, 64);
    assert.equal(report.retainedHdrInputs, false); assert.equal(report.afterDispose.graph.retainedBytes, 0);
    assert.equal(report.characterInputsAfter.bytes, 0);
    for (const [i, record] of report.records.entries()) {
      assert.equal(record.frame, i + 1); assert.equal(record.sequence.sampleIndex, i);
      assert.equal(record.sequence.count, 64); assert.equal(record.sequence.seed, 0);
      assert.equal(record.controller.support.global, i === 0); assert.equal(record.controller.lastSubmittedGeneration, i + 1);
    }
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'optical-presentation') {
    assert.ok(!native && !priorRun); assert.deepEqual(report.errors, []);
    assert.equal(report.width, 32); assert.equal(report.height, 16); assert.equal(report.checkedFocusPixels, 512);
    assert.equal(report.exposure, 2); assert.equal(report.rejectedControls, 7);
    assert.equal(report.ownerModules, 1); assert.equal(report.ownerPipelines, 1);
    assert.ok(report.maxRgbError <= .001); assert.ok(report.maxDepthError < .02);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'optical-line') {
    assert.ok(!native && !priorRun);
    assert.ok(['direct', 'specular', 'glossy'].includes(report.role));
    assert.equal(report.params.lineLighting, true); assert.equal(report.params.worldGeometry, false);
    assert.equal(report.width, 32); assert.equal(report.height, 16); assert.equal(report.triangleCount, 94800);
    assert.ok(report.wrongPixels > 0 && report.contribution > .01);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false); assert.deepEqual(report.errors, []);
  } else if (mode === 'character-inputs') {
    assert.ok(!native && !priorRun && !sharedArchive);
    assert.equal(report.records.length, 4); assert.deepEqual(report.records.map(r => r.generation), [1, 2, 3, 4]);
    assert.equal(report.simultaneousSlots, 3); assert.equal(report.reusedFirstSlot, true);
    assert.equal(report.afterOff.bytes, 0); assert.equal(report.afterDispose.bytes, 0); assert.deepEqual(report.errors, []);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'optical-sparse') {
    assert.ok(!native && !priorRun); assert.deepEqual(report.errors, []);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
    if (report.frames) {
      assert.equal(report.frames, 74); assert.equal(report.sampling, 'empty');
      assert.equal(report.freshTransport, false); assert.equal(report.afterDispose.retainedBytes, 0);
      assert.equal(report.baselineComparison.byteExactReadbacks, 60); assert.equal(report.baselineComparison.sampleFrames, 0);
    } else {
      assert.equal(report.records.length, 16); assert.deepEqual(report.size, [16, 8]);
      for (const mode of ['owned', 'borrowed']) assert.equal(report.records.filter(r => r.guideHistory === mode).length, 8);
    }
  } else if (mode === 'optical-support') {
    assert.ok(native); assert.equal(report.records.length, 12);
    assert.deepEqual(report.records.map(r => r.id), ['static', 'dynamic', 'wide-penumbra', 'reflection', 'nonplanar', 'camera-motion', 'camera-reflection', 'invalid-normal', 'disocclusion', 'normal-disocclusion', 'history-missing', 'indirect-full']);
    assert.ok(report.witnesses >= 30000 && report.shadowWitnesses >= 14000);
    assert.ok(report.rejected > 0 && report.accumulated > 0); assert.equal(report.rejected + report.accumulated, report.size[0] * report.size[1]);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false); assert.deepEqual(report.errors, []);
  } else if (mode === 'temporal-owner') {
    assert.equal(report.frames, 64); assert.ok(report.maximum < .0001 && report.minimumCount >= 64 - 2 ** -17);
    assert.ok(report.maximumCount <= 64 && report.maximumDisplayQuantizationUnits <= 1);
    assert.deepEqual(report.transitions.map(r => r.id), ['optics', 'scene', 'transport', 'origin', 'view', 'gap']);
    assert.equal(report.staleAfterDiscardRejected, true); assert.equal(report.afterDispose.retainedBytes, 0); assert.equal(report.afterDispose.closed, true);
    assert.equal(report.uniformSlots, 3); assert.equal(report.beforeOff.retainedBytes, report.size[0] * report.size[1] * 96 + 3 * 32);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false); assert.deepEqual(report.errors, []);
  } else if (mode === 'central-guide') {
    assert.equal(report.receipts.length, 7); assert.equal(report.characterTriangles, 94800); assert.ok(report.sampledDepthDifferences > 100);
    for (const r of report.receipts) { assert.ok(r.actorPixels > 32 && r.maximumDepthError < .0001 && r.maximumCocError < .0001 && r.maximumMotionUnits <= 1); }
    assert.equal(report.temporal.frames, 64); assert.equal(report.temporal.guides, 'actual-central-gpu'); assert.equal(report.temporal.movingAccepted, false);
    assert.ok(report.temporal.minimumCount >= 64 - 2 ** -17 && report.temporal.minimumCount <= 64 && report.temporal.maximum < .0001);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false); assert.deepEqual(report.errors, []);
  } else if (mode === 'temporal') {
    assert.equal(report.accumulatedFrames, 64); assert.ok(report.maximumError < .0001);
    assert.equal(report.controls.length, 15); assert.equal(report.controlErrors.length, 15);
    assert.equal(new Set(report.controls).size, 15); assert.deepEqual(report.controlErrors.map(r => r.id), report.controls);
    for (const r of report.controlErrors) assert.ok(r.maximum < .0001);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false); assert.deepEqual(report.errors, []);
  } else if (mode === 'optical-motion') {
    assert.ok(priorRun && native); assert.equal(report.sameCocDepth, true); assert.equal(report.actualVectorAndMask, true);
    assert.equal(report.receipts.length, 9); assert.ok(report.receipts.find(r => r.id === 'static').legacyStaticCharacterErrors > 32);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false); assert.deepEqual(report.errors, []);
  } else if (mode === 'transport') {
    assert.equal(report.batchByteExact, true); assert.equal(report.receipts.length, 4);
    assert.deepEqual(report.receipts.map(r => r.mode), ['warmup', 'serial-a', 'batch', 'serial-b']);
    for (const r of report.receipts) assert.ok(r.parity.maximum <= .004 && r.defocusDifference.maximum > .01);
    assert.equal(report.transport.recordBytes, 24903680); assert.equal(report.transport.maxTiles, 4);
    assert.equal(report.characterTriangles, 94800); assert.equal(report.performanceAccepted, false); assert.equal(report.qualityAccepted, false);
  } else if (mode === 'character') {
    assert.equal(report.poses.length, 2); assert.equal(report.rayCount, 256);
    for (const p of report.poses) {
      assert.equal(p.triangles, 94800); assert.equal(p.vertices, 65691);
      assert.ok(p.hits > 20 && p.misses > 20 && p.maximumDistanceError <= .0001 && p.maximumUvError <= .001);
    }
    assert.ok(report.opticalPrimary.characterPixels > 100 && report.opticalPrimary.wrongSilhouettePixels > 100);
    assert.ok(report.opticalPrimary.maximumDistanceError <= .0001 && report.opticalPrimary.maximumMaterialError <= .004);
    assert.equal(report.opticalPrimary.lateRaster, false); assert.equal(report.opticalPrimary.raySubsetTriangles, 0);
    assert.equal(report.opticalPrimary.fullMeshTriangles, 94800);
    assert.deepEqual(report.invalidMetadataControls, ['absent', 'invalid-range', 'fractional']);
    assert.ok(report.equalDistanceTie.hits > 0); assert.equal(report.equalDistanceTie.preferredTriangle, 0);
    assert.equal(report.equalDistanceTie.reversedLeafOrder, true);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'frame') {
    assert.equal(report.geometryMismatches, 0); assert.ok(report.geometryWitnesses > 100);
  } else if (mode === 'pixel') {
    assert.equal(report.parity.length, 2);
    for (const p of report.parity) assert.ok(p.error.maximum <= .004);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else if (mode === 'lens') {
    assert.ok(report.parity.maximum <= .004 && report.indirectParity.maximum <= .004);
    assert.ok(report.wrongError.maximum > .004 && report.indirectWrongError.maximum > .004);
    assert.ok(report.indirectContribution.maximum > .01);
    assert.equal(report.stateABI.additionalTextureBytes, 0);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  } else {
    assert.equal(report.stageCount, 5); assert.equal(report.recordBytesPerPixel, mode === 'glossy' ? 1120 : mode === 'glass' ? 1104 : 384);
    if (mode === 'glossy') {
      assert.equal(report.compactionByteExact, true); assert.equal(report.originalRecordBytesPerPixel, 5344);
      assert.equal(report.maximumRays, 6); assert.ok(report.multiRayPixels > 0);
    }
    assert.ok(report.parity.maximum <= .004);
    if (mode === 'glass') {
      for (const key of ['ringPixels', 'insideLenses', 'outsideLenses', 'refractedPixels', 'transmittedPixels', 'threeLegPixels'])
        assert.ok(Number.isSafeInteger(report[key]) && report[key] > 0);
      assert.equal(report.insideLenses + report.outsideLenses, report.ringPixels);
    } else assert.ok(report.directParity.maximum <= .004);
    assert.ok(report.wrongError.maximum > .004 && report.contribution.maximum > .01);
    assert.equal(report.qualityAccepted, false); assert.equal(report.performanceAccepted, false);
  }
  const entries = [];
  const maxArtifactBytes = mode === 'hidden-background' || mode === 'optical-game' && ['lab-motion', 'lab-profile'].includes(report.scenario)
    ? 256 * 1024 ** 2 : 64 * 1024 ** 2;
  let bytesRead = 0;
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.equal(basename(name), name); assert.ok(!name.includes('\\'));
    const bytes = await readFile(join(input, name)); bytesRead += bytes.length;
    assert.ok(bytesRead < maxArtifactBytes); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
    const compressed = name.endsWith('.bin') && bytes.length > 32768;
    entries.push({ name, file: name + (compressed ? '.gz' : ''), bytes,
      stored: compressed ? gzipSync(bytes, { level: 9 }) : bytes, compressed });
  }
  entries.push({ name: 'report.json', file: 'report.json', bytes: reportBytes, stored: reportBytes, compressed: false });
  // Validate GPU inputs before creating the immutable destination.
  await mkdir(output); await mkdir(join(output, 'gpu')); await mkdir(join(output, 'sources'));
  const artifacts = {}; let storedArtifactBytes = 0, sharedArtifactFiles = 0, deduplicatedArtifactFiles = 0;
  for (const e of entries) {
    const own = ['optical-game', 'hidden-background'].includes(mode) ? Object.values(artifacts).find(pin => pin.bytes === e.bytes.length && pin.sha256 === sha(e.bytes)) : undefined;
    if (own) { artifacts[e.name] = { ...own }; deduplicatedArtifactFiles++; continue; }
    const shared = sharedIndex?.artifacts[e.name] ?? (['optical-line', 'optical-presentation', 'optical-game', 'hidden-background'].includes(mode)
      ? Object.values(sharedIndex?.artifacts ?? {}).find(pin => pin.bytes === e.bytes.length && pin.sha256 === sha(e.bytes)) : undefined);
    if (shared && shared.bytes === e.bytes.length && shared.sha256 === sha(e.bytes)) {
      const stored = await readFile(join(sharedArchive, shared.file));
      assert.equal(stored.length, shared.storedBytes); assert.equal(sha(stored), shared.storedSha256);
      artifacts[e.name] = { ...shared, file: relative(output, join(sharedArchive, shared.file)).replaceAll('\\', '/') };
      sharedArtifactFiles++;
      continue;
    }
    await writeFile(join(output, 'gpu', e.file), e.stored, { flag: 'wx' });
    storedArtifactBytes += e.stored.length;
    artifacts[e.name] = { file: `gpu/${e.file}`, compressed: e.compressed, bytes: e.bytes.length,
      sha256: sha(e.bytes), storedBytes: e.stored.length, storedSha256: sha(e.stored) };
  }
  const root = fileURLToPath(new URL('../', import.meta.url)), sources = {};
  const selectedSources = sourcesByMode[mode];
  for (const path of selectedSources) {
    const bytes = await readFile(resolve(root, path)), file = `sources/${path.replaceAll('/', '__')}.txt`;
    const shared = sharedIndex?.sources[path];
    if (shared && shared.bytes === bytes.length && shared.sha256 === sha(bytes)) {
      const saved = await readFile(join(sharedArchive, shared.file)); assert.equal(sha(saved), shared.sha256);
      sources[path] = { ...shared, file: relative(output, join(sharedArchive, shared.file)).replaceAll('\\', '/') }; continue;
    }
    await writeFile(join(output, file), bytes, { flag: 'wx' }); sources[path] = { file, bytes: bytes.length, sha256: sha(bytes) };
  }
  const nativeArtifacts = {};
  if (native) {
    const manifestBytes = await readFile(join(native, 'manifest.json')), manifest = JSON.parse(manifestBytes);
    assert.equal(manifest.records.length, mode === 'optical-support' ? 3 : mode === 'central-guide' ? 4 : ['temporal', 'temporal-owner'].includes(mode) ? 2 : mode === 'lens' ? 24 : ['character', 'optical-motion'].includes(mode) ? 6 : mode === 'transport' ? 18 : 15); assert.equal(manifest.nagaValidated, true);
    assert.equal(manifest.runtimeActivated, false); assert.equal(manifest.gpuExecuted, false);
    const files = [['manifest.json', manifestBytes]];
    for (const pin of manifest.records) {
      assert.match(pin.file, /^(lab|world-dry|world-dry-relief)\/[a-z0-9-]+\.wgsl$/);
      const bytes = await readFile(join(native, pin.file)); bytesRead += bytes.length;
      assert.ok(bytesRead < 64 * 1024 ** 2); assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
      assert.equal(pin.validation.exitCode, 0); assert.match(pin.validation.stdout, /PASS Naga; no GPU pipeline or dispatch executed/);
      files.push([pin.file, bytes]);
    }
    for (const [name, bytes] of files) {
      const compressed = bytes.length > 32768, file = `native/${name}${compressed ? '.gz' : ''}`;
      const stored = compressed ? gzipSync(bytes, { level: 9 }) : bytes;
      await mkdir(dirname(join(output, file)), { recursive: true });
      await writeFile(join(output, file), stored, { flag: 'wx' });
      nativeArtifacts[name] = { file, compressed, bytes: bytes.length, sha256: sha(bytes), storedBytes: stored.length, storedSha256: sha(stored) };
    }
  }
  const priorArtifacts = {}; let storedPriorBytes = 0;
  if (priorRun) {
    const rawReport = await readFile(join(priorRun, 'report.json')), previous = JSON.parse(rawReport);
    assert.equal(previous.executionPassed, true); assert.equal(previous.qualityAccepted, false); assert.equal(previous.performanceAccepted, false);
    const priorEntries = [['report.json', rawReport]];
    if (mode === 'optical-game') {
      assert.equal(previous.scenario, 'lab-motion'); assert.deepEqual(previous.errors, []);
      assert.equal(previous.width, report.width); assert.equal(previous.height, report.height);
      assert.equal(previous.frames, 64); assert.equal(previous.ordinaryAccepted, false);
      const names = Object.keys(report.pins).filter(name => /^frame\d+-(scene|focus|resolved|uniform|bvh)\.bin$|^frame\d+\.png$/.test(name));
      assert.equal(names.length, 30);
      for (const name of names) assert.equal(report.pins[name].sha256, previous.pins[name].sha256, name);
    }
    if (mode === 'optical-motion') {
      assert.equal(sha(rawReport), report.inputReportSha256); assert.equal(previous.ordinaryAccepted, false);
      assert.deepEqual(previous.errors, []); assert.equal(previous.receipts.length, 9);
      for (const r of previous.receipts.filter(r => r.referenceCount)) assert.ok(r.maximumReferenceQuantizationUnits <= 1);
    }
    const priorNames = ['optical-motion', 'optical-game'].includes(mode) ? Object.keys(previous.pins) : ['mean4.bin', 'mean16.bin', 'mean64.bin', 'sharp64.bin', 'samples4.bin', 'samples16.bin', 'samples64.bin', 'reference4-f64.bin', 'reference16-f64.bin', 'reference64-f64.bin'];
    for (const name of priorNames) {
      assert.equal(basename(name), name); assert.ok(!name.includes('\\'));
      const b = await readFile(join(priorRun, name)), pin = previous.pins[name];
      assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256); priorEntries.push([name, b]);
      bytesRead += b.length; assert.ok(bytesRead < maxArtifactBytes);
    }
    if (mode === 'transport') assert.equal(sha(priorEntries.find(([n]) => n === 'mean16.bin')[1]), report.pins['prior-serial-mean16.bin'].sha256);
    await mkdir(join(output, 'prior'));
    for (const [name, b] of priorEntries) {
      if (mode === 'optical-game') {
        const shared = Object.values(artifacts).find(pin => pin.bytes === b.length && pin.sha256 === sha(b));
        if (shared) { priorArtifacts[name] = { ...shared }; continue; }
      }
      const compressed = b.length > 32768, stored = compressed ? gzipSync(b, { level: 9 }) : b;
      const file = `prior/${name}${compressed ? '.gz' : ''}`; await writeFile(join(output, file), stored, { flag: 'wx' });
      storedPriorBytes += stored.length;
      priorArtifacts[name] = { file, compressed, bytes: b.length, sha256: sha(b), storedBytes: stored.length, storedSha256: sha(stored) };
    }
  }
  await writeFile(join(output, 'index.json'), JSON.stringify({ mode, scope: report.scope, artifacts, sources, nativeArtifacts, ...(priorRun ? { priorArtifacts } : {}), ...(sharedArchive ? { sharedArchive: basename(sharedArchive) } : {}) }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ gpuFiles: entries.length, nativeFiles: Object.keys(nativeArtifacts).length,
    sources: selectedSources.length, priorFiles: Object.keys(priorArtifacts).length, rawBytes: bytesRead, sharedArtifactFiles, deduplicatedArtifactFiles,
    storedBytes: storedArtifactBytes + Object.values(nativeArtifacts).reduce((n, e) => n + e.storedBytes, 0)
      + storedPriorBytes }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  pack(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
