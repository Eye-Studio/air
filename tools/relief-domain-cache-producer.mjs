import { assembleBodyQueryModule, bodyQueryProtocolWGSL } from '../shaders/webgpu/body-query-stage.mjs';
import { createReliefInlineDomainWGSL } from './relief-inline-domain.mjs';
import { buildReliefDomainSkipCandidate } from './relief-domain-skip-candidate.mjs';
import { reliefDomainCacheTypesWGSL } from './relief-domain-cache-abi.mjs';
const once = (s, a, b) => { if (s.split(a).length !== 2) throw Error('Domain producer source drift'); return s.replace(a, b); };
export function buildReliefDomainCacheProducer(stage, selector, { pointFrame, grid }) {
  // The fixed-source candidate validates canonical identity; only its exact
  // broad helper is reused, not its expensive root-loop integration.
  const prior = buildReliefDomainSkipCandidate(stage, selector, { pointFrame, grid });
  const broad = selector.functionRange(prior.code, 'qaInlineBroadSupported').text;
  const helper = createReliefInlineDomainWGSL({ pointFrame, grid, selector });
  const root = selector.functionRange(stage.code, 'bodyQueryMain');
  let base = stage.code.slice(0, root.start) + stage.code.slice(root.end);
  base = once(base, '@compute @workgroup_size(64, 1, 1)', '');
  for (const declaration of ['struct BodyQuery { origin: vec3f, direction: vec3f, }',
    '@group(3) @binding(0) var<storage, read> bodyQueries: array<BodyQuery>;',
    '@group(3) @binding(1) var<storage, read_write> bodyQueryResults: array<f32>;']) base = once(base, declaration, '');
  const types = reliefDomainCacheTypesWGSL.replace('var<storage,read> qaDomainHeaders', 'var<storage,read_write> qaDomainHeaders');
  const entry = bodyQueryProtocolWGSL() + helper.code + '\n' + broad + types + `
@group(3) @binding(11) var<storage,read_write> qaDomainCacheRecords: array<QaDomainCacheRecord>;
@compute @workgroup_size(64,1,1)
fn qaDomainCacheMain(@builtin(global_invocation_id) gid: vec3u) {
  let admission = qaDomainAdmission;
  if (admission.slotsPerQuery == 0u || admission.slotsPerQuery > 128u || admission.queryCount > 65536u) { return; }
  let rayCount = min(admission.queryCount,min(arrayLength(&bodyQueries),arrayLength(&qaDomainHeaders)));
  let id = gid.x;
  if (id >= rayCount * admission.slotsPerQuery || id >= arrayLength(&qaDomainCacheRecords)) { return; }
  let rayId = id / admission.slotsPerQuery; let slot = id % admission.slotsPerQuery;
  qaDomainCacheRecords[id] = QaDomainCacheRecord(vec4f(0.0),vec4u(admission.frameTag,admission.sourceTag,rayId,0u));
  if (slot == 0u) { qaDomainHeaders[rayId] = QaDomainCacheHeader(vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4u(0u)); }
  if (admission.frameTag == 0u || admission.sourceTag == 0u || !globalReliefEnabled()
    || arrayLength(&qaRectCells) != ${grid.width * grid.height}u) { return; }
  let query = bodyQueries[rayId]; let ro = query.origin; let rd = query.direction;
  let rdLen = length(rd);
  if (!qaDFinite(rdLen) || rdLen <= 1e-12 || any(abs(ro)>vec3f(1e9)) || any(abs(rd)>vec3f(1e9))) { return; }
  let shell = intersectGravityBodyShellRange(ro,rd,uGravityBodyRadius()+globalRelief[5]);
  let anchor = qaInlineFrameWord(0u); let frameGrid = qaInlineFrameWord(4u);
  let offset = ro - anchor.xyz; let a = dot(rd,rd); let b = dot(offset,rd);
  let radius = globalRelief[u32(globalRelief[15])+36u];
  let c = dot(offset,offset) - radius*radius; let discriminant = b*b-a*c;
  if (!qaDFinite(discriminant) || discriminant < 0.0 || !(a>0.0)) { return; }
  // This sphere only schedules work. Each emitted interval independently
  // proves its rounded world/source/broad bounds before it can enable a skip.
  let root = sqrt(discriminant);
  let begin = max(0.01,max(shell.x,(-b-root)/a));
  let finish = min(shell.y,(-b+root)/a);
  let cell = qaRectCells[0u].bounds;
  let span = anchor.w * min((cell.z-cell.x)/abs(frameGrid.z),(cell.w-cell.y)/abs(frameGrid.w))/rdLen;
  if (!qaDFinite(begin)||!qaDFinite(finish)||!qaDFinite(span)||!(span>0.0)||!(finish>begin)
    ||begin<0.0||finish>1e9) { return; }
  let count = u32(clamp(ceil((finish-begin)/span),0.0,f32(admission.slotsPerQuery)));
  if (count == 0u) { return; }
  let end = min(finish,begin+span*f32(count));
  if (slot == 0u) {
    qaDomainHeaders[rayId] = QaDomainCacheHeader(vec4f(ro,0.0),vec4f(rd,0.0),vec4f(begin,span,end,f32(count)),
      vec4u(admission.frameTag,admission.sourceTag,rayId,1u));
  }
  if (slot >= count) { return; }
  let lo = begin+span*f32(slot); let hi = min(end,begin+span*f32(slot+1u));
  if (!(hi>lo)) { return; }
  let world = qaInlineWorldDomain(QaWorldInput(ro,lo,rd,hi));
  if (world.positionLo.w != 1.0 || world.positionHi.w != 1.0 || world.radial.z != 1.0 || !qaInlineBroadSupported(world)) { return; }
  let field = qaInlineSourceRectangle(QaRectWorld(world.positionLo,world.positionHi,world.coordinate,world.radial));
  if (field.heightAndCount.w != 1.0) { return; }
  qaDomainCacheRecords[id] = QaDomainCacheRecord(vec4f(lo,hi,field.field.xy),
    vec4u(admission.frameTag,admission.sourceTag,rayId,1u));
}
`;
  const buffer = (binding, type, minBindingSize) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });
  const module = assembleBodyQueryModule(base, selector, stage.bindGroups.slice(0, 3), entry, 'qaDomainCacheMain', [
    buffer(0,'read-only-storage',32), buffer(6,'read-only-storage',32), buffer(9,'storage',64),
    buffer(10,'uniform',16), buffer(11,'storage',32),
  ]);
  return { id: 'qaDomainCacheProducer', ...module, manifest: { qaOnly: true, recordStride: 32, headerStride: 64,
    admissionBytes: 16, sourceGridBinding: 6, headersBinding: 9, admissionBinding: 10, recordsBinding: 11,
    sourceFrame: 'Same immutable canonical scene/globalRelief bindings',
    schedule: 'Source broad sphere clipped by body shell; one source-cell physical span; bounded capacity only affects acceleration coverage',
    hostGenerationOwnershipRequired: true, qualityAccepted: false, performanceAccepted: false,
    activation: 'Standalone split-domain QA only; no ordinary registration' } };
}
