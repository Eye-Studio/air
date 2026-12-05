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

const witnessBlock = `        if(process.env.${ROCKET_POST_READY_WITNESS_ENV}==='1'){
          assert.ok(process.env.AIR_ROCKET_PAIR_BOOTSTRAP==='1','Post-ready witness requires pair bootstrap');
          assert.equal(rhi.getCoreCompilationStatus().state,'ready','Post-ready witness requires stable core');
          assert.equal(rhi.getReflectionCompilationStatus().base,'ready','Post-ready witness requires stable reflection base');
          assert.ok(afterCommit,'Post-ready witness requires committed v4 packet');
          assert.equal(fixture.scene.relief[0],4,'Post-ready witness requires v4 relief header');
          assert.equal(input.packet.globalReliefPointFrame.length,64,'Post-ready witness requires v4 point frame');
          const relief=rhi.getReliefSourceStatus();
          assert.equal(relief.current,'point-pair-v3-v4');
          assert.equal(relief.state,'ready','Post-ready witness requires ready relief source');
          assert.equal(relief.error,null,'Post-ready witness rejects relief error drift');
          const postReadyWarm=${ROCKET_POST_READY_WITNESS_WARM_EXCLUDE},postReadyCount=${ROCKET_POST_READY_WITNESS_SAMPLE_COUNT};
          for(let w=0;w<postReadyWarm;w++){await draw(true,true);await awaitSamples();}
          const postReadyMeasuredBase=samples.length;
          const postReadyRows=[];
          for(let i=0;i<postReadyCount;i++){
            assert.equal(samples.length,postReadyMeasuredBase+i,'Post-ready witness rejects async sample carry-in');
            const before=samples.length,wallT=performance.now();
            await draw(true,true);
            await awaitSamples();
            const owned=samples.slice(before);
            assert.equal(owned.length,1,'Post-ready witness requires one serial GPU sample per draw');
            const sample=owned[0];
            assert.ok(sample&&Number.isFinite(sample.gpuFrameMs)&&sample.gpuFrameMs>=0,'Invalid post-ready GPU sample');
            if(sample.passes!==undefined){
              assert.ok(Array.isArray(sample.passes)&&sample.passes.length>0,'Truncated post-ready pass set');
            }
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

/** Fail closed when archived harness bytes drift from the pinned receipt. */
export function assertPinnedRocketRhiFrameHarness(source) {
  if (typeof source !== 'string') throw TypeError('Rocket harness source string required');
  const digest = sha256Hex(source);
  if (digest !== ROCKET_RHI_FRAME_GPU_PIN_SHA256) {
    throw Error(`Rocket RHI frame harness pin mismatch (got ${digest})`);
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
  assertPinnedRocketRhiFrameHarness(source);
  if (source.includes(ROCKET_POST_READY_WITNESS_MARKER.trim())) {
    throw TypeError('Rocket post-ready witness already applied');
  }
  const [head, tail] = assertUniqueAnchor(source);
  const patched = head + witnessBlock + ROCKET_POST_READY_WITNESS_ANCHOR + tail;
  assertUniqueAnchor(patched);
  if (patched.split(String(ROCKET_POST_READY_WITNESS_SAMPLE_COUNT)).length < 3) {
    throw Error('Rocket post-ready witness sample count anchor missing');
  }
  return ROCKET_POST_READY_WITNESS_MARKER + patched;
}