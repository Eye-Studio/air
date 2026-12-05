import { createHash } from 'node:crypto';

/** Archived paired headless harness (`tools/rocket-rhi-frame-gpu.mjs` research tree). */
export const ROCKET_RHI_FRAME_GPU_PIN_SHA256 =
  'fc38b2e00e360dac991abbed4b5675ffbdc9f1aa6495172add78370c055c32a3';

export const ROCKET_POST_READY_WITNESS_MARKER =
  '// rocketPostReadyWitness:pair-bootstrap-v4-post-ready-120\n';

export const ROCKET_POST_READY_WITNESS_ANCHOR =
  "        await save('pair-bootstrap.json',{initial,firstVisibleMs,firstCoreReadyMs,fullyReadyMs:performance.now()-creationStart,";

export const ROCKET_POST_READY_WITNESS_ENV = 'AIR_ROCKET_POST_READY_WITNESS';

export const ROCKET_POST_READY_WITNESS_SAMPLE_COUNT = 120;

export const ROCKET_POST_READY_WITNESS_WARM_EXCLUDE = 8;

/** Pinned `rocket-rhi-frame-gpu.mjs` pair-bootstrap preparation loop assert (non-witness). */
export const ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS = 420_000;

/** QA witness-only bootstrap ceiling in staged harness (`AIR_ROCKET_POST_READY_WITNESS=1`). */
export const ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS = 660_000;

/** Pinned harness parent `runOwnedProcess` deadline when pair-bootstrap without witness. */
export const ROCKET_PAIR_BOOTSTRAP_OWNER_DEADLINE_MS = 900_000;

/** Staged witness + pair-bootstrap owned-child deadline (still below outer launcher). */
export const ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS = 810_000;

/** `spawnSync` ceiling for `stage-rocket-post-ready-control.mjs --run` (parent of harness owner). */
export const ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS = 840_000;

/** Coordinator worker slot budget this lane is sized for. */
export const ROCKET_POST_READY_WORKER_SLOT_MS = 900_000;

export const ROCKET_POST_READY_WORKER_EVIDENCE_RESERVE_MS =
  ROCKET_POST_READY_WORKER_SLOT_MS - ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS;

/** Witness owner minus witness bootstrap budget; reserved for warmup + post-ready sampling. */
export const ROCKET_POST_READY_WITNESS_OWNER_RESERVED_MS =
  ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS - ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS;

export const ROCKET_PAIR_BOOTSTRAP_PREP_ASSERT_SOURCE =
  `assert.ok(performance.now()-creationStart<${ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS},'Bootstrap preparation deadline');`;

/** Unique pin substring for pair-bootstrap branch inside parent `runOwnedProcess`. */
export const ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN =
  "process.env.AIR_ROCKET_PAIR_BOOTSTRAP==='1'?900000";

export const ROCKET_POST_READY_PAIR_CAPABILITY = 'point-pair-v3-v4';

/** Align with relief runtime gate pass ids (headless gpuPassMs labels). */
export const ROCKET_POST_READY_REQUIRED_PASS_LABELS = Object.freeze([
  'pro-trace',
  'direct-tiled-light-transport',
  'glass-tiled-light-transport',
  'pro-atmosphere',
  'specular-stage-specularExpand',
  'specular-stage-specularSolarLighting',
]);

export const ROCKET_POST_READY_REFLECTION_PASS_LABELS = Object.freeze([
  'glass-tiled-light-transport',
  'specular-stage-specularExpand',
  'specular-stage-specularSolarLighting',
]);

export const ROCKET_POST_READY_FORBIDDEN_RELIEF_STATES = Object.freeze([
  'queued',
  'prepared',
  'compiling',
  'error',
]);

const witnessBlock = `        if(process.env.${ROCKET_POST_READY_WITNESS_ENV}==='1'){
          assert.ok(process.env.AIR_ROCKET_PAIR_BOOTSTRAP==='1','Post-ready witness requires pair bootstrap');
          assert.ok(afterCommit,'Post-ready witness requires committed v4 packet');
          assert.equal(fixture.scene.relief[0],4,'Post-ready witness requires v4 relief header');
          assert.equal(input.packet.globalReliefPointFrame.length,64,'Post-ready witness requires v4 point frame');
          const postReadyForbiddenReliefStates=${JSON.stringify(ROCKET_POST_READY_FORBIDDEN_RELIEF_STATES)};
          const postReadyRequiredPassLabels=${JSON.stringify(ROCKET_POST_READY_REQUIRED_PASS_LABELS)};
          const postReadyReflectionPassLabels=${JSON.stringify(ROCKET_POST_READY_REFLECTION_PASS_LABELS)};
          const assertPostReadyRelief=(relief)=>{
            assert.equal(relief.current,'${ROCKET_POST_READY_PAIR_CAPABILITY}','Post-ready witness requires pair v4 bank');
            assert.equal(relief.requested,null,'Post-ready witness rejects in-flight relief lease');
            assert.ok(!postReadyForbiddenReliefStates.includes(relief.state),\`Post-ready witness rejects relief state \${relief.state}\`);
            assert.equal(relief.error,null,'Post-ready witness rejects relief error drift');
          };
          const assertPostReadyHost=(core,reflection)=>{
            assert.equal(core.state,'ready','Post-ready witness requires stable core');
            assert.equal(reflection.base,'ready','Post-ready witness requires stable reflection base');
          };
          const assertPostReadyGpuSample=(sample)=>{
            assert.ok(sample&&typeof sample==='object','Post-ready witness requires GPU sample object');
            assert.ok(sample.passes===undefined,'Post-ready witness rejects legacy .passes samples');
            assert.ok(Number.isFinite(sample.gpuFrameMs)&&sample.gpuFrameMs>0,'Post-ready witness requires nonzero finite gpuFrameMs');
            assert.equal(sample.gpuPassTruncated,false,'Post-ready witness rejects truncated pass timing');
            const passes=sample.gpuPassMs;
            assert.ok(passes&&typeof passes==='object','Post-ready witness requires gpuPassMs map');
            for(const label of postReadyRequiredPassLabels){
              assert.ok(Object.hasOwn(passes,label),\`Post-ready witness missing pass label \${label}\`);
              const ms=passes[label];
              assert.ok(Number.isFinite(ms)&&ms>=0,\`Post-ready witness invalid pass timing \${label}\`);
            }
            for(const label of postReadyReflectionPassLabels){
              assert.ok(passes[label]>0,\`Post-ready witness requires timed reflection pass \${label}\`);
            }
          };
          assertPostReadyHost(rhi.getCoreCompilationStatus(),rhi.getReflectionCompilationStatus());
          assertPostReadyRelief(rhi.getReliefSourceStatus());
          const postReadyWarm=${ROCKET_POST_READY_WITNESS_WARM_EXCLUDE},postReadyCount=${ROCKET_POST_READY_WITNESS_SAMPLE_COUNT};
          for(let w=0;w<postReadyWarm;w++){await draw(true);await awaitSamples();}
          const postReadyMeasuredBase=samples.length;
          const postReadyRows=[];
          for(let i=0;i<postReadyCount;i++){
            assert.equal(samples.length,postReadyMeasuredBase+i,'Post-ready witness rejects async sample carry-in');
            assertPostReadyHost(rhi.getCoreCompilationStatus(),rhi.getReflectionCompilationStatus());
            assertPostReadyRelief(rhi.getReliefSourceStatus());
            const before=samples.length,wallT=performance.now();
            await draw(true);
            await awaitSamples();
            const owned=samples.slice(before);
            assert.equal(owned.length,1,'Post-ready witness requires one serial GPU sample per draw');
            const sample=owned[0];
            assertPostReadyGpuSample(sample);
            postReadyRows.push({index:i,wallMs:performance.now()-wallT,gpu:sample});
          }
          assert.equal(postReadyRows.length,postReadyCount,'Post-ready witness sample count');
          const postReadyGpuMs=postReadyRows.map(row=>row.gpu.gpuFrameMs);
          await save('pair-post-ready-witness.json',{marker:'rocketPostReadyWitness:pair-bootstrap-v4-post-ready-120',
            warmExclude:postReadyWarm,sampleCount:postReadyCount,
            v4:{headerWord:fixture.scene.relief[0],pointFrameWords:input.packet.globalReliefPointFrame.length},
            target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight},
            status:{core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),source:rhi.getReliefSourceStatus()},
            summary:{gpu:summarizeMs(postReadyGpuMs)},
            raw:postReadyRows,
            scope:'Headless paired Rocket RHI post-ready GPU frame/pass samples; not ordinary browser RAF/FPS qualification'});
        }
`;

export function sha256Hex(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** Strict ordering for witness prep, owned child, outer launcher, and worker slot. */
export function assertRocketPostReadyWitnessTimeoutOrdering() {
  if (ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS >= ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS) {
    throw Error('Witness bootstrap prep must be less than witness pair owner deadline');
  }
  if (ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS >= ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS) {
    throw Error('Witness pair owner deadline must be less than stage spawn timeout');
  }
  if (ROCKET_POST_READY_CONTROL_STAGE_SPAWN_TIMEOUT_MS >= ROCKET_POST_READY_WORKER_SLOT_MS) {
    throw Error('Stage spawn timeout must be less than worker slot');
  }
  if (ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS <= ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS) {
    throw Error('Witness bootstrap prep must exceed default pair-bootstrap prep deadline');
  }
  if (ROCKET_POST_READY_WITNESS_OWNER_RESERVED_MS <= 0) {
    throw Error('Witness owner reserve must be positive');
  }
  if (ROCKET_POST_READY_WORKER_EVIDENCE_RESERVE_MS <= 0) {
    throw Error('Worker evidence reserve must be positive');
  }
}

export function buildRocketPostReadyWitnessBootstrapPrepAssert() {
  return (
    `const bootstrapPrepDeadlineMs=process.env.${ROCKET_POST_READY_WITNESS_ENV}==='1'` +
    `?${ROCKET_POST_READY_WITNESS_BOOTSTRAP_PREP_MS}:${ROCKET_PAIR_BOOTSTRAP_PREP_DEADLINE_MS};` +
    "assert.ok(performance.now()-creationStart<bootstrapPrepDeadlineMs,'Bootstrap preparation deadline');"
  );
}

export function buildRocketPostReadyWitnessPairOwnerDeadlineExpr() {
  return (
    `process.env.AIR_ROCKET_PAIR_BOOTSTRAP==='1'?(process.env.${ROCKET_POST_READY_WITNESS_ENV}==='1'` +
    `?${ROCKET_POST_READY_WITNESS_PAIR_OWNER_DEADLINE_MS}:${ROCKET_PAIR_BOOTSTRAP_OWNER_DEADLINE_MS})`
  );
}

/** Staged harness only: keep 420000 default unless opt-in witness env is set. */
export function applyRocketPostReadyWitnessBootstrapBudget(source) {
  if (typeof source !== 'string') throw TypeError('Rocket post-ready witness source string required');
  if (source.includes('bootstrapPrepDeadlineMs')) {
    throw TypeError('Rocket post-ready witness bootstrap budget already applied');
  }
  const parts = source.split(ROCKET_PAIR_BOOTSTRAP_PREP_ASSERT_SOURCE);
  if (parts.length !== 2) {
    throw Error('Rocket pair-bootstrap preparation assert anchor missing or duplicated');
  }
  return parts[0] + buildRocketPostReadyWitnessBootstrapPrepAssert() + parts[1];
}

/** Staged harness only: witness+pair path lowers owned-child deadline; non-witness pair stays 900000. */
export function applyRocketPostReadyWitnessOwnerDeadline(source) {
  if (typeof source !== 'string') throw TypeError('Rocket post-ready witness source string required');
  const witnessExpr = buildRocketPostReadyWitnessPairOwnerDeadlineExpr();
  if (source.includes(witnessExpr)) {
    throw TypeError('Rocket post-ready witness owner deadline already applied');
  }
  const parts = source.split(ROCKET_PAIR_BOOTSTRAP_RUN_OWNED_PAIR_DEADLINE_PIN);
  if (parts.length !== 2) {
    throw Error('Rocket pair-bootstrap runOwnedProcess deadline pin missing or duplicated');
  }
  return parts[0] + witnessExpr + parts[1];
}

/** Fail closed when archived harness bytes drift from the pinned receipt. */
export function assertPinnedRocketRhiFrameHarness(source) {
  if (typeof source !== 'string') throw TypeError('Rocket harness source string required');
  const digest = sha256Hex(source);
  if (digest !== ROCKET_RHI_FRAME_GPU_PIN_SHA256) {
    throw Error(`Rocket RHI frame harness pin mismatch (got ${digest})`);
  }
}

export function assertPostReadyReliefSource(relief) {
  if (!relief || typeof relief !== 'object') throw TypeError('Relief source status required');
  if (relief.current !== ROCKET_POST_READY_PAIR_CAPABILITY) {
    throw Error(`Post-ready witness requires pair v4 bank (got ${relief.current})`);
  }
  if (relief.requested !== null) throw Error('Post-ready witness rejects in-flight relief lease');
  if (ROCKET_POST_READY_FORBIDDEN_RELIEF_STATES.includes(relief.state)) {
    throw Error(`Post-ready witness rejects relief state ${relief.state}`);
  }
  if (relief.error !== null && relief.error !== undefined) {
    throw Error('Post-ready witness rejects relief error drift');
  }
}

export function assertPostReadyHostReadiness({ core, reflection }) {
  if (!core || core.state !== 'ready') throw Error('Post-ready witness requires stable core');
  if (!reflection || reflection.base !== 'ready') {
    throw Error('Post-ready witness requires stable reflection base');
  }
}

export function assertPostReadyGpuSample(sample) {
  if (!sample || typeof sample !== 'object') throw Error('Post-ready witness requires GPU sample object');
  if (sample.passes !== undefined) throw Error('Post-ready witness rejects legacy .passes samples');
  if (!Number.isFinite(sample.gpuFrameMs) || sample.gpuFrameMs <= 0) {
    throw Error('Post-ready witness requires nonzero finite gpuFrameMs');
  }
  if (sample.gpuPassTruncated !== false) throw Error('Post-ready witness rejects truncated pass timing');
  const passes = sample.gpuPassMs;
  if (!passes || typeof passes !== 'object') throw Error('Post-ready witness requires gpuPassMs map');
  for (const label of ROCKET_POST_READY_REQUIRED_PASS_LABELS) {
    if (!Object.hasOwn(passes, label)) throw Error(`Post-ready witness missing pass label ${label}`);
    const ms = passes[label];
    if (!Number.isFinite(ms) || ms < 0) throw Error(`Post-ready witness invalid pass timing ${label}`);
  }
  for (const label of ROCKET_POST_READY_REFLECTION_PASS_LABELS) {
    if (!(passes[label] > 0)) throw Error(`Post-ready witness requires timed reflection pass ${label}`);
  }
}

function assertUniqueAnchor(source) {
  const parts = source.split(ROCKET_POST_READY_WITNESS_ANCHOR);
  if (parts.length !== 2) throw Error('Rocket post-ready witness pair-bootstrap anchor drift');
  return parts;
}

/**
 * Opt-in exact-source extension for the archived pairBootstrap block only.
 * Default harness source is unchanged until callers apply this transform.
 */
export function applyRocketPostReadyWitness(source) {
  if (typeof source !== 'string') throw TypeError('Rocket post-ready witness source string required');
  if (source.includes(ROCKET_POST_READY_WITNESS_MARKER.trim())) {
    throw TypeError('Rocket post-ready witness already applied');
  }
  assertPinnedRocketRhiFrameHarness(source);
  const [head, tail] = assertUniqueAnchor(source);
  let patched = head + witnessBlock + ROCKET_POST_READY_WITNESS_ANCHOR + tail;
  assertUniqueAnchor(patched);
  if (patched.split(String(ROCKET_POST_READY_WITNESS_SAMPLE_COUNT)).length < 3) {
    throw Error('Rocket post-ready witness sample count anchor missing');
  }
  patched = applyRocketPostReadyWitnessBootstrapBudget(patched);
  patched = applyRocketPostReadyWitnessOwnerDeadline(patched);
  assertRocketPostReadyWitnessTimeoutOrdering();
  return ROCKET_POST_READY_WITNESS_MARKER + patched;
}