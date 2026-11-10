// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import vm from 'node:vm';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';
import { loadOpticalLabMotionFrames } from '../tools/helpers/optical-lab-motion-frames.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { withCharacterBvhVisibility } from '../shaders/webgpu/character-bvh-visibility.mjs';
import { withApertureLensState } from '../shaders/webgpu/aperture-lens-state.mjs';
import { createApertureTransportGraph } from '../shaders/webgpu/aperture-transport-graph.mjs';
import { createOpticalCentralGuide } from '../shaders/webgpu/optical-central-guide.mjs';
import { createRayOutputMotionWGSL } from '../shaders/webgpu/ray-output-motion.mjs';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { postMixHalfBounds } from '../tools/dof-reactive-gpu.mjs';
import {restoreHistoricalOpticsSafety} from './helpers/optics-safety-source-revision.mjs';

const W = 512, H = 320, N = W * H;
const reader = createOpticalEvidenceReader(new URL('../docs/evidence/dof-lab-motion-qualified-20261108/', import.meta.url));
const sha = b => createHash('sha256').update(b).digest('hex');
const text = b => restoreHistoricalOpticsSafety(b);
const load = async (role, name) => (await reader).readArtifact(`${role}/${name}`);
const reports = Promise.all(['eager', 'deferred'].map(async role => JSON.parse(await load(role, 'report.json'))));
const median = values => { const s = [...values].sort((a, b) => a - b); return (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
async function decoded(role, report, name) {
  const pin = report.readbacks[name]; assert.ok(pin, name);
  const stride = name.endsWith('-control-alpha.bin') ? 1 : name.endsWith('-mask.bin') ? 4 : 8;
  assert.equal(pin.bytes, N * stride); assert.ok(/^[a-f0-9]{64}$/.test(pin.sha256));
  assert.ok(report.pins[pin.file]);
  const raw = gunzipSync(await load(role, pin.file), { maxOutputLength: pin.bytes });
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}

test('entry-v0 historical: all archive/report pins authenticate, preserve scope, share prior assets and retire all resources', async () => {
  const a = await reader, values = await reports;
  for (const name of Object.keys(a.index.artifacts)) await a.readArtifact(name);
  assert.equal(a.index.packerSha256, sha(await readFile(new URL('../tools/pack-dof-motion-evidence.mjs', import.meta.url))));
  assert.ok(a.index.rawInputBytes <= 512 * 1024 ** 2); assert.ok(a.index.storedBlobBytes <= 256 * 1024 ** 2);
  assert.ok(a.index.sharedArtifacts > 0); assert.equal(a.index.gpuSpeedupAccepted, false);
  assert.match(a.index.sourceRoles.eager, /historical/); assert.match(a.index.sourceRoles.deferred, /current/);
  for (const [i, role] of ['eager', 'deferred'].entries()) {
    const r = values[i]; assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
    assert.equal(r.width, W); assert.equal(r.height, H); assert.equal(r.frames, 64);
    assert.equal(r.records.length, 64); assert.equal(Object.keys(r.readbacks).length, 384);
    for (const flag of ['qualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) {
      assert.equal(r[flag], false); assert.equal(a.index[flag], false);
    }
    for (const [name, pin] of Object.entries(r.pins)) {
      const retained = a.index.artifacts[`${role}/${name}`];
      assert.equal(retained.bytes, pin.bytes); assert.equal(retained.sha256, pin.sha256);
    }
    assert.equal(r.hostAfter.latestGeneration, 64); assert.equal(r.hostAfter.lastGeneration, 64);
    assert.equal(r.hostAfter.submittedFrames, 64); assert.equal(r.hostAfter.pending, false);
    assert.equal(r.hostAfter.resources, 0); assert.equal(r.hostAfter.transport.recordBytes, 0);
    assert.equal(r.hostAfter.inputs.bytes, 0); assert.equal(r.hostAfter.inputs.inFlight, 0);
    assert.equal(r.hostAfter.pose.bytes, 0); assert.equal(r.ownerAfter.retainedBytes, 0);
  }
  assert.deepEqual(values[0].adapterInfo, values[1].adapterInfo);
});

test('entry-v0 historical: all 384 decoded readbacks and all executed WGSL are identical across eager/deferred schedules', async () => {
  const [eager, deferred] = await reports;
  assert.deepEqual(Object.keys(eager.readbacks).sort(), Object.keys(deferred.readbacks).sort());
  for (const name of Object.keys(eager.readbacks))
    assert.deepEqual(await decoded('eager', eager, name), await decoded('deferred', deferred, name), name);
  const shaders = Object.keys(eager.pins).filter(n => n.endsWith('.wgsl'));
  assert.ok(shaders.length >= 30);
  assert.deepEqual(shaders.sort(), Object.keys(deferred.pins).filter(n => n.endsWith('.wgsl')).sort());
  for (const name of shaders) assert.deepEqual(await load('eager', name), await load('deferred', name), name);
});

test('entry-v0 historical: 64 true frames retain exact uniform/pose/root/camera/BVH continuity and timing samples, not a speed gate', async t => {
  const fixture = await loadOpticalLabMotionFrames(), values = await reports;
  const times = [[], []];
  for (const frame of fixture.frames) {
    const data = frame.buildBvh(), bvhHash = sha(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    for (const [i, role] of ['eager', 'deferred'].entries()) {
      const r = values[i].records[frame.frame - 1];
      assert.equal(r.frame, frame.frame); assert.equal(r.poseId, frame.poseId); assert.equal(r.rootShift, frame.rootShift);
      assert.deepEqual(r.cameraPosition, frame.cameraPosition);
      assert.equal(r.host.latestGeneration, frame.frame); assert.equal(r.host.lastGeneration, frame.frame);
      assert.equal(r.host.latestBvhSha256, bvhHash); assert.equal(r.host.lastBvhSha256, bvhHash);
      assert.deepEqual(await load(role, `frame${frame.frame}-uniform.bin`), frame.uniform);
      const post = await load(role, `frame${frame.frame}-post-uniform.bin`); assert.equal(post.length, 208);
      assert.equal(post.readFloatLE(8 * 4), .25); assert.equal(post.readFloatLE(9 * 4), frame.frame === 1 ? 1 : 0);
      for (const word of [10, 11, 12, 13, 23]) assert.equal(post.readFloatLE(word * 4), 0, 'DOF/MB/denoising/coverage disabled');
      for (let c = 0; c < 3; c++) {
        assert.equal(post.readFloatLE((16 + c) * 4), Math.fround(frame.cameraPosition[c]));
        assert.equal(post.readFloatLE((32 + c) * 4), frame.uniform.readFloatLE((108 + c) * 4));
      }
      const raw = await load(role, `frame${frame.frame}-gpu-time.bin`); assert.equal(raw.length, 16);
      const ns = raw.readBigUInt64LE(8) - raw.readBigUInt64LE(0); assert.ok(ns > 0n && ns < 120000000000n);
      assert.equal(Number(ns), r.gpuNs); times[i].push(Number(ns) / 1e6);
    }
  }
  const warmEightMedians = times.map(v => median(v.slice(8)));
  assert.ok(warmEightMedians.every(Number.isFinite));
  assert.equal(values[1].scheduling.analysis, 'after-all-64-GPU-frames');
  assert.ok(values[1].scheduling.deferredReadbackBytes < 512 * 1024 ** 2);
  t.diagnostic(JSON.stringify({ warmEightMediansMs: warmEightMedians, gpuSpeedupAccepted: false,
    scope: 'CPU schedule changed; no A/B/A, engine gain, clock causality or FPS acceptance' }));
});

test('entry-v0 historical: full 64-frame post oracle rederives local masks, motion, exact alpha and thresholded protected/escaped responses', async () => {
  const [, r] = await reports; let previous = [null, null], priorScene = null, totalProtected = 0, totalEscaped = 0;
  let totalAnyNumericEscaped = 0;
  for (let f = 1; f <= 64; f++) {
    const names = ['scene', 'reactive-post', 'control-post', 'focus', 'mask', 'control-alpha'];
    const [scene, reactive, control, focus, mask, controlAlpha] = await Promise.all(names.map(n => decoded('deferred', r, `frame${f}-${n}.bin`)));
    let masked = 0, moving = 0, maximumRgb = 0, protectedChanged = 0, escapedChanged = 0, anyNumericEscaped = 0;
    const differences = [0, 0];
    for (let p = 0; p < N; p++) {
      const at = p * 8, vx = decodeHalf(focus.readUInt16LE(at + 4)), vy = decodeHalf(focus.readUInt16LE(at + 6));
      assert.ok(Number.isFinite(vx) && Number.isFinite(vy) && Number.isFinite(decodeHalf(focus.readUInt16LE(at + 2))));
      assert.equal(focus.readUInt16LE(at), 0);
      const velocity2 = vx * vx + vy * vy; moving += velocity2 > .0001;
      const bit = mask[p * 4]; assert.ok(bit === 0 || bit === 255); masked += bit === 255;
      assert.equal(mask[p * 4 + 1], 0); assert.equal(mask[p * 4 + 2], 0); assert.equal(mask[p * 4 + 3], 0);
      assert.ok(controlAlpha[p] === 0 || controlAlpha[p] === 1);
      assert.equal(scene.readUInt16LE(at + 6), bit ? 0 : controlAlpha[p] * 0x3c00);
      let changed = false, anyNumericChange = false;
      for (let c = 0; c < 3; c++) {
        const current = decodeHalf(scene.readUInt16LE(at + c * 2)); assert.ok(Number.isFinite(current));
        maximumRgb = Math.max(maximumRgb, current);
        if (priorScene) {
          const delta = Math.abs(current - decodeHalf(priorScene.readUInt16LE(at + c * 2)));
          if (delta > .01) changed = true;
          if (delta > 0) anyNumericChange = true;
        }
      }
      const mixes = [false, false];
      for (const [i, output] of [reactive, control].entries()) {
        const eligible = (i === 0 ? !bit && controlAlpha[p] === 1 : controlAlpha[p] === 1) && velocity2 <= .0001;
        assert.equal(output.readUInt16LE(at + 6), eligible ? 0x3c00 : 0);
        const blend = f > 1 && eligible && previous[i].readUInt16LE(at + 6) === 0x3c00;
        for (let c = 0; c < 3; c++) {
          const currentWord = scene.readUInt16LE(at + c * 2), actual = output.readUInt16LE(at + c * 2);
          assert.ok(Number.isFinite(decodeHalf(actual)));
          if (blend) {
            const bounds = postMixHalfBounds(previous[i].readUInt16LE(at + c * 2), currentWord);
            assert.ok(actual === bounds.lower || actual === bounds.upper, `frame${f} pixel${p} channel${c}`);
          } else assert.equal(actual, currentWord);
          if (actual !== currentWord) mixes[i] = true;
        }
        differences[i] += mixes[i];
      }
      if (changed && mixes[1] && !mixes[0]) protectedChanged++;
      if (changed && mixes[0]) escapedChanged++;
      if (anyNumericChange && mixes[0]) anyNumericEscaped++;
    }
    const record = r.records[f - 1];
    assert.equal(masked, record.maskPixels); assert.equal(moving, record.movingPixels); assert.equal(maximumRgb, record.maximumRgb);
    assert.equal(differences[0], record.reactiveHistoryDifferences); assert.equal(differences[1], record.controlHistoryDifferences);
    assert.equal(protectedChanged, record.protectedChangedPixels); assert.equal(escapedChanged, record.escapedChangedPixels);
    if (f >= 17 && f <= 33 || f >= 41 && f <= 49) assert.ok(moving > 0); else assert.equal(moving, 0);
    assert.ok(masked > 0); assert.equal(escapedChanged, 0);
    // Independently derived from decoded RGB, not a claimed report counter.
    // Numeric equality treats +0 and -0 alike; no positive delta is thresholded away.
    assert.equal(anyNumericEscaped, 0, `frame${f}: history changed RGB after any numeric source change`);
    totalProtected += protectedChanged; totalEscaped += escapedChanged;
    totalAnyNumericEscaped += anyNumericEscaped;
    previous = [reactive, control]; priorScene = scene;
  }
  assert.equal(totalProtected, 106791); assert.equal(totalEscaped, 0);
  assert.equal(totalAnyNumericEscaped, 0);
  // Both the explicit .01 counters and stronger positive-delta audit describe
  // this sequence only, never general visibility or image-quality acceptance.
});

test('entry-v0 historical: current helper/source snapshots and generated shader identities are strict; only eager driver is historical', async () => {
  const [eager, deferred] = await reports;
  for (const name of Object.keys(deferred.pins).filter(n => /^(?:motion-host-)?source-/.test(n))) {
    const path = name.replace(/^(?:motion-host-)?source-/, '').replace(/\.txt$/, '').replaceAll('__', '/');
    const current = await readFile(new URL('../' + path, import.meta.url));
    assert.equal(text(await load('deferred', name)), text(current), path);
    assert.equal(text(await load('eager', name)), text(current), path);
  }
  assert.equal(text(await load('deferred', 'tool-source.mjs.txt')), text(await readFile(new URL('../tools/dof-lab-motion-gpu.mjs', import.meta.url))));
  assert.notEqual(text(await load('eager', 'tool-source.mjs.txt')), text(await load('deferred', 'tool-source.mjs.txt')));
  const h = withApertureLensState(withCharacterBvhVisibility(await loadRayTransport('glass'))), ray = h.ray;
  const params = { maxSpheres: 32, worldGeometry: false, primaryWater: false, primarySkyDeferred: false, cloudTransport: false, lineLighting: true };
  const generated = { focus: createRayOutputMotionWGSL({ h, params, pass: 'focusMetadata' }),
    reactive: createRayOutputMotionWGSL({ h, params, pass: 'outputResolvedReactive' }),
    control: createRayOutputMotionWGSL({ h, params, pass: 'outputResolved' }),
    prefilter: ray.createRayDofCoherentPrefilterWGSL(), reduce: ray.createRayDofCoherentReduceWGSL(),
    gather: ray.createRayDofSplitGatherWGSL(), coarseGather: ray.createRayDofSplitCoarseGatherWGSL(),
    reconstruct: ray.createRayDofSplitReconstructWGSL(), composite: ray.createRayDofCompositeWGSL(),
    reactiveSeed: ray.createRayDofReactiveSeedWGSL(), reactiveHorizontal: ray.createRayDofReactiveDilateWGSL('horizontal'),
    reactiveVertical: ray.createRayDofReactiveDilateWGSL('vertical') };
  vm.runInNewContext(await readFile(new URL('../shaders/webgpu/post.js', import.meta.url), 'utf8'), { window: h.window });
  generated.post = h.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float');
  for (const [name, code] of Object.entries(generated)) assert.equal((await load('deferred', name + '.wgsl')).toString(), restoreHistoricalOpticsSafety(code));
  assert.equal((await load('deferred', 'motion-host-central-guide.wgsl')).toString(), createOpticalCentralGuide({ h, params }));
  const graph = createApertureTransportGraph({ h, params, features: { reflections: true, glossy: true } });
  assert.equal((await load('deferred', 'motion-host-primary.wgsl')).toString(), graph.primary);
  assert.equal((await load('deferred', 'motion-host-center.wgsl')).toString(), graph.centerPrimary);
  for (const role of graph.roles) for (const [name, code] of Object.entries(role.graph.files))
    assert.equal((await load('deferred', `motion-host-${role.id}-${name}.wgsl`)).toString(), code);
  // Every other used shader is authenticated and equal between executions above.
  assert.equal(Object.keys(eager.readbacks).length, 384);
});
