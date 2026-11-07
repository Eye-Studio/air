const originalNames = ['glossy-prepare.wgsl', 'glossy-center.wgsl', 'glossy-rays.wgsl',
  'glossy-expand.wgsl', 'glossy-lighting.wgsl', 'glossy-compose.wgsl'];
const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Dry Glossy source anchor drift');
  return source.replace(from, to);
};
function struct(source, name) {
  const matches = [...source.matchAll(new RegExp(`\\bstruct\\s+${name}\\s*\\{[^}]*\\}`, 'g'))];
  if (matches.length !== 1) throw Error(`Expected canonical ${name} struct`);
  return matches[0][0];
}

/** Dry resource representation only: no sampling/BRDF changes or runtime admission.
 * The canonical dry source must prohibit water geometry for every secondary ray. */
export function compactDryGlossy({ h, graph, params } = {}) {
  if (params?.primaryWater !== false) throw Error('Dry Glossy requires primaryWater:false');
  const canonical = h.manifest.buildGlossyTransportWGSL(h.ray, params), m = graph?.manifest;
  if (!m || m.bytesPerPixel !== 5344 || m.entryPoint !== 'glossyMain'
      || m.layouts?.GlossyStageBase?.stride !== 224 || m.tileABI?.group !== 2
      || m.tileABI.binding !== 1 || m.tileABI.bytes !== 16
      || JSON.stringify(Object.keys(graph.files ?? {})) !== JSON.stringify(originalNames)
      || JSON.stringify(m) !== JSON.stringify(canonical.manifest)
      || originalNames.some(n => graph.files[n] !== canonical.files[n]))
    throw Error('Expected exact finalized canonical six-stage 5344B tiled Glossy graph');
  const builder = h.window.EngineGlossyTransportBuilder, range = builder.functionRange;
  const selector = h.window.EngineWgslModuleSelector;
  const helperPool = builder.generateGlossyContinuations(h.manifest.buildRayPassWGSL(h.ray, 'glossy', params)).helpersWGSL;
  const sampleFields = [{ name: 'hit', type: 'Hit' }, { name: 'sampleDir', type: 'vec3f' },
    { name: 'useApprox', type: 'f32' }, { name: 'baseWeight', type: 'f32' }, { name: 'color', type: 'vec3f' }];
  const scalar = { size: 4, alignment: 4 }, vector = { size: 12, alignment: 16 };
  const sampleLayout = builder.layout(sampleFields, { Hit: m.layouts.Hit, f32: scalar, vec3f: vector });
  const pixelFields = [...['isGlossy', 'usePassThrough', 'atmosphereDist', 'pad', 'rayCount',
    'centerHitDist', 'centerIsEmissive', 'blurAmount'].map(name => ({ name, type: 'f32' })),
  { name: 'base', type: 'GlossyStageBase' }, { name: 'samples', type: 'array<GlossyDrySample, 6>' }];
  const pixelLayout = builder.layout(pixelFields, { f32: scalar, GlossyStageBase: m.layouts.GlossyStageBase,
    'array<GlossyDrySample, 6>': { size: sampleLayout.stride * 6, alignment: sampleLayout.alignment } });
  if (sampleLayout.stride !== 144 || pixelLayout.stride !== 1120 || pixelLayout.members.at(-1).offset !== 256)
    throw Error('Dry Glossy layout drift');

  // Require the literal canonical opaque expansion that the new transient leaf
  // reconstructs. Do not infer dry semantics from a flag or simplify shade math.
  const expansion = range(helperPool, 'glossyExpandSample').text;
  const opaque = `    var leaf: GlossyContinuationLeaf;
    leaf.ro = origin;
    leaf.rd = sampleDir;
    leaf.hit = h;
    leaf.useShaded = u.flags1.z;
    leaf.useApprox = useApprox;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    sample.leaves[0] = leaf;`;
  once(expansion, opaque, '');
  const files = {};
  for (const name of originalNames.filter(n => n !== 'glossy-expand.wgsl')) {
    let code = graph.files[name];
    if (/GlossyDry/.test(code)) throw Error('Dry Glossy namespace collision');
    const entry = range(code, 'glossyMain').text;
    if (name === 'glossy-lighting.wgsl') {
      const begin = '  if (gid.z >= 12u) { return; }';
      const at = entry.indexOf(begin);
      if (at < 0 || entry.split(begin).length !== 2) throw Error('Glossy lighting lane policy drift');
      // Keep the original pixel/tile/record guards. Each sample owns one color.
      const main = entry.slice(0, at) + `  if (gid.z >= 6u) { return; }
  if (glossyStageRecords[recordIndex].isGlossy < 0.5 || glossyStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  if (gid.z >= u32(glossyStageRecords[recordIndex].rayCount)) { return; }
  let sample = glossyStageRecords[recordIndex].samples[gid.z];
  let origin = glossyStageRecords[recordIndex].base.reflOrigin;
  var leaf: GlossyContinuationLeaf;
  leaf.ro = origin;
  leaf.rd = sample.sampleDir;
  leaf.hit = sample.hit;
  leaf.useShaded = u.flags1.z;
  leaf.useApprox = sample.useApprox;
  leaf.inWater = 0.0;
  leaf.waterPath = 0.0;
  leaf.status = f32(WATER_SEC_OPAQUE);
  leaf.weight = 1.0;
  glossyStageRecords[recordIndex].samples[gid.z].color = glossyLightLeaf(leaf, false);
}`;
      code = once(code, entry, main);
    }
    if (name === 'glossy-center.wgsl' || name === 'glossy-rays.wgsl') {
      const trace = range(code, 'glossyTraceSample').text;
      code = once(code, trace, once(trace, '  sample.rayCount = 1.0;\n', ''));
    }
    if (name === 'glossy-compose.wgsl') {
      const reflection = range(code, 'glossySampleReflectionColor').text;
      const original = range(helperPool, 'glossySampleReflectionColor').text;
      if (reflection !== original) throw Error('Canonical Glossy reflection color drift');
      code = once(code, reflection, `fn glossySampleReflectionColor(origin: vec3f, sample: GlossyContinuationSample) -> vec3f {
  var color = sample.color;
  color = attenuatePrimaryWater(origin, sample.hit, color);
  return color;
}`);
    }
    code = once(code, struct(code, 'GlossyContinuationSample'), builder.declaration('GlossyDrySample', sampleFields).trim());
    code = once(code, struct(code, 'GlossyContinuationPixel'), builder.declaration('GlossyDryPixel', pixelFields).trim());
    code = code.replaceAll('GlossyContinuationSample', 'GlossyDrySample').replaceAll('GlossyContinuationPixel', 'GlossyDryPixel');
    files[name] = selector.selectStageModuleSource(code, 'glossyMain');
  }
  const stages = Object.keys(files), phases = ['prepare', 'center', 'rays', 'lighting', 'compose'];
  const manifest = structuredClone(m);
  manifest.primaryWater = false; manifest.recordType = 'GlossyDryPixel'; manifest.bytesPerPixel = pixelLayout.stride;
  manifest.stages = stages; manifest.stageOrder = phases;
  manifest.dispatchWorkgroupsZ = { prepare: 1, center: 1, rays: 5, lighting: 6, compose: 1 };
  delete manifest.binding.expand;
  manifest.layouts = { Hit: structuredClone(m.layouts.Hit), GlossyStageBase: structuredClone(m.layouts.GlossyStageBase),
    GlossyDrySample: sampleLayout, GlossyDryPixel: pixelLayout };
  manifest.memoryExamples = m.memoryExamples.map(({ width, height }) => ({ width, height,
    bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576 }));
  manifest.execution = 'Dry prepare -> center -> rays(5) -> lighting(6) -> compose; immutable scene/frame, bounded tile ownership.';
  manifest.diagnosticOnly = true; manifest.qualityAccepted = false; manifest.performanceAccepted = false; manifest.ordinaryAccepted = false;
  // The old helper pool still declares water records and must not be consumed by
  // downstream adapters; the selected files are the authoritative closures.
  const result = { ...structuredClone(graph), files, manifest };
  delete result.helpersWGSL;
  return result;
}
