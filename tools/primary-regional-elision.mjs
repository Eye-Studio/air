// QA-only new consumer qualification; ordinary manifest routing is unchanged.
import { createHash } from 'node:crypto';
import { elideRegionalCoarseParent } from '../shaders/webgpu/regional-parent-elision.mjs';
import { validateLayouts } from './dawn-capture-compile.mjs';
import { RETAINED_PRIMARY_CAPTURE, RETAINED_PRIMARY_SOURCE } from './retained-primary-stage.mjs';

export const PRIMARY_REGIONAL_BASE_SHA256 = RETAINED_PRIMARY_SOURCE;
export const PRIMARY_REGIONAL_CANDIDATE_SHA256 = 'd6222739fed970f2fff875b4d043067bf8144ed882a3183b14977cdfa37c1c2f';
export const PRIMARY_REGIONAL_MANIFEST = Object.freeze({ qaOnly:true,
  sourceVariant:'primary-regional-parent-elision', baseSourceSha256:PRIMARY_REGIONAL_BASE_SHA256,
  candidateSourceSha256:PRIMARY_REGIONAL_CANDIDATE_SHA256,
  method:'Exact shared regional single-call elision, isolated Primary consumer only',
  finiteImmutableSourceRequired:true, compileAccepted:false, qualityAccepted:false,
  performanceAccepted:false, ordinaryAccepted:false, portableWgslCertificate:false });

export function transformPrimaryRegionalStage(stage, selector) {
  const sha = value => createHash('sha256').update(value).digest('hex');
  if (!stage || stage.schemaVersion !== 1 || stage.kind !== 'isolated-primary-from-retained-scene'
      || stage.captureSha256 !== RETAINED_PRIMARY_CAPTURE || stage.sourceSha256 !== PRIMARY_REGIONAL_BASE_SHA256
      || typeof stage.code !== 'string' || sha(stage.code) !== PRIMARY_REGIONAL_BASE_SHA256
      || stage.entryPoint !== 'traceMain' || stage.sourceVariant !== undefined
      || stage.ordinaryFrame !== false || stage.historicalGBufferIsOracle !== false || stage.performanceAccepted !== false
      || stage.fps !== null || stage.width !== 788 || stage.height !== 559
      || !Array.isArray(stage.dispatch) || stage.dispatch.length !== 3
      || [99,70,1].some((v,i) => stage.dispatch[i] !== v)
      || !Array.isArray(stage.bindGroups) || stage.bindGroups.length !== 2
      || typeof selector?.functionRange !== 'function') throw Error('Exact fresh retained Primary sidecar and selector required');
  validateLayouts(stage.bindGroups);
  const targets = stage.bindGroups[1].entries;
  if (targets.length !== 4 || Array.from(targets).some((e,i) => !e || e.binding !== i || e.visibility !== 4
      || e.storageTexture?.access !== 'write-only' || e.storageTexture.viewDimension !== '2d'
      || e.storageTexture.format !== (i ? 'rgba16float' : 'rgba32float'))) throw Error('Canonical four-target Primary layout required');
  const code = elideRegionalCoarseParent(stage.code, selector.functionRange);
  if (sha(code) !== PRIMARY_REGIONAL_CANDIDATE_SHA256) throw Error('Shared Primary regional candidate drift');
  return { ...structuredClone(stage), code, sourceSha256:PRIMARY_REGIONAL_CANDIDATE_SHA256,
    sourceVariant:'primary-regional-parent-elision', baseSourceSha256:PRIMARY_REGIONAL_BASE_SHA256,
    qaOnly:true, candidateAdmission:PRIMARY_REGIONAL_MANIFEST };
}
