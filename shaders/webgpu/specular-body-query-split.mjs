/** Pure, opt-in graph rewrite. Scheduling and GPU acceptance belong to the host. */
const STAGES = ['prepare', 'expand', 'lighting', 'solarLighting', 'compose'];
const FILES = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const BODY_FILE = 'specular-body-query.wgsl';
const OPAQUE = 'specularTraceOpaqueSceneResultWithBody';
const SCENE = 'specularTraceSceneResultWithBody';
// Pins cover only the canonical target policies, not historical/global relief implementations.
const FUNCTION_PINS = { traceOpaqueSceneResult: 0x3826c3bc, traceSceneResult: 0xbf5203fe,
  intersectGravityBodyHit: 0x36d6f893, intersectWaterSurface: 0x38498d18, specularMain: 0x9bdf40a5 };
const STRUCT_PINS = { GravityBodyHit: 0xda13708e, SpecularCompactPixel: 0x8ba3895c,
  SpecularContinuationLeaf: 0x88bedcd6, SpecularStageBase: 0xc8c93018, Hit: 0x59a675a1 };
const LAYOUT_PINS = { Hit: 0x0145ffea, SpecularStageBase: 0xb0a74717,
  SpecularContinuationLeaf: 0xd815ef90, SpecularCompactPixel: 0x7b6f43f0 };

function hash(text) {
  let value = 2166136261;
  for (const c of text.replace(/\s+/g, '')) value = Math.imul(value ^ c.charCodeAt(0), 16777619) >>> 0;
  return value;
}

function replaceOne(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Specular body-query policy changed: ' + before);
  return source.replace(before, after);
}

export function splitSpecularBodyQuery(graph, { functionRange, selectStageModuleSource } = {}) {
  const m = graph?.manifest;
  if (typeof functionRange !== 'function' || typeof selectStageModuleSource !== 'function'
    || !graph?.files || Object.keys(graph.files).join() !== FILES.join()
    || m?.stages?.join() !== FILES.join() || m.stageOrder?.join() !== STAGES.join()
    || m.entryPoint !== 'specularMain' || m.primaryWater !== false || m.bytesPerPixel !== 384
    || m.recordType !== 'SpecularCompactPixel' || m.workgroupSize?.join() !== '8,8,1'
    || m.binding?.group !== 2 || m.binding.binding !== 0 || m.tileABI?.group !== 2
    || m.tileABI.binding !== 1 || m.tileABI.type !== 'uniform' || m.tileABI.bytes !== 16
    || m.tileABI.dynamicOffset !== true || m.transientAlias
    || STAGES.some(stage => m.binding[stage] !== (stage === 'compose' ? 'read' : 'read_write'))
    || (m.dispatchWorkgroupsZ && STAGES.some(stage =>
      m.dispatchWorkgroupsZ[stage] !== undefined && m.dispatchWorkgroupsZ[stage] !== 1))) {
    throw TypeError('Expected canonical tiled five-stage dry 384-byte Specular graph');
  }
  for (const [name, pin] of Object.entries(LAYOUT_PINS)) {
    const l = m.layouts?.[name];
    if (!l?.members || hash(JSON.stringify([l.alignment, l.size, l.stride,
      l.members.map(f => [f.name, f.type, f.offset, f.size, f.alignment])])) !== pin) {
      throw Error('Specular body-query layout policy changed: ' + name);
    }
  }
  const range = (source, name) => {
    const r = functionRange(source, name);
    if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end) || r.start < 0
      || r.end <= r.start || source.slice(r.start, r.end) !== r.text
      || !r.text.startsWith('fn ' + name + '(')) throw Error('Specular body-query stale function range: ' + name);
    return r.text;
  };
  for (const [name, source] of Object.entries(graph.files)) {
    if (typeof source !== 'string' || /\b(?:specularTrace\w*WithBody|specularBodyQuery\w*)\b/.test(source)) {
      throw Error('Specular body-query name collision: ' + name);
    }
    const names = [...source.matchAll(/\b(?:fn|struct|alias)\s+(\w+)/g)].map(match => match[1]);
    if (new Set(names).size !== names.length) throw Error('Specular body-query duplicate declaration: ' + name);
    const bindings = [...source.matchAll(/@group\(2\)\s*@binding\((\d+)\)[^;]*;/g)].map(match => match[0]);
    if (bindings.length !== 2
      || !bindings.includes('@group(2) @binding(1) var<uniform> glassTile: GlassTileParams;')
      || !bindings.includes(`@group(2) @binding(0) var<storage, ${name === FILES[4] ? 'read' : 'read_write'}> specularStageRecords: array<SpecularCompactPixel>;`)) {
      throw Error('Specular body-query binding policy changed');
    }
    for (const [type, pin] of Object.entries(STRUCT_PINS)) {
      const declaration = source.match(new RegExp('struct ' + type + '\\s*\\{[^}]*\\}'))?.[0];
      if (!declaration || hash(declaration) !== pin) throw Error('Specular body-query record policy changed: ' + type);
    }
  }
  const source = graph.files[FILES[1]];
  const functions = {};
  for (const [name, pin] of Object.entries(FUNCTION_PINS)) {
    functions[name] = range(source, name);
    if (hash(functions[name]) !== pin) throw Error('Specular body-query function policy changed: ' + name);
  }
  if (hash(range(graph.files[FILES[0]], 'specularMain')) !== 0xff493ff5) {
    throw Error('Specular body-query Prepare policy changed');
  }
  const main = functions.specularMain;
  const trace = '  let h2 = traceScene(base.reflOrigin, base.reflDir);';
  const prefix = main.slice(0, main.indexOf(trace));
  const bodyMain = prefix + `  let body = intersectGravityBodyHit(base.reflOrigin, base.reflDir);
  specularStageRecords[recordIndex].leaf.ro = body.normal;
  specularStageRecords[recordIndex].leaf.rd = vec3f(body.t, body.isTerrain, 0.0);
}`;
  const expandMain = replaceOne(main, trace, `  let temp = specularStageRecords[recordIndex].leaf;
  let body = GravityBodyHit(temp.rd.x, temp.rd.y, temp.ro);
  let h2 = ${SCENE}(base.reflOrigin, base.reflDir, 0.0, body).hit;`);
  const signature = 'skipRing: f32) -> SceneTraceResult';
  const opaque = replaceOne(replaceOne(replaceOne(functions.traceOpaqueSceneResult,
    'fn traceOpaqueSceneResult(', `fn ${OPAQUE}(`), signature,
    'skipRing: f32, bodyHit: GravityBodyHit) -> SceneTraceResult'),
  '  let bodyHit = intersectGravityBodyHit(ro, rd);', '');
  const scene = replaceOne(replaceOne(replaceOne(functions.traceSceneResult,
    'fn traceSceneResult(', `fn ${SCENE}(`), signature,
    'skipRing: f32, bodyHit: GravityBodyHit) -> SceneTraceResult'),
  'traceOpaqueSceneResult(ro, rd, skipRing)', `${OPAQUE}(ro, rd, skipRing, bodyHit)`);
  const bodySource = selectStageModuleSource(replaceOne(source, main, bodyMain), 'specularMain');
  const expandSource = selectStageModuleSource(replaceOne(source, main, expandMain)
    + '\n' + opaque + '\n' + scene + '\n', 'specularMain');
  const files = { [FILES[0]]: graph.files[FILES[0]], [BODY_FILE]: bodySource,
    [FILES[1]]: expandSource, ...Object.fromEntries(FILES.slice(2).map(name => [name, graph.files[name]])) };
  const stageOrder = ['prepare', 'bodyQuery', 'expand', 'lighting', 'solarLighting', 'compose'];
  return { ...graph, files, manifest: { ...m, stages: Object.keys(files), stageOrder,
    binding: { ...m.binding, bodyQuery: 'read_write' },
    dispatchWorkgroupsZ: { ...m.dispatchWorkgroupsZ, bodyQuery: 1 },
    transientAlias: {
      recordType: 'SpecularCompactPixel', bytesPerPixel: 384,
      producer: 'bodyQuery', consumer: 'expand', lifetime: 'after prepare, before expand',
      fields: { 'leaf.ro': 'GravityBodyHit.normal', 'leaf.rd': 'vec3f(t, isTerrain, 0.0)' },
      contract: 'Prepare writes only metadata/base. No live leaf.ro/rd consumers precede Expand. '
        + 'BodyQuery writes only leaf.ro/rd for eligible records. Expand consumes GravityBodyHit(t,isTerrain,normal) '
        + 'then overwrites the entire leaf with a fresh canonical leaf before lighting. '
        + 'All six stages use the same tile, scratch, scene and uniform snapshot; no interleaved tile reuse.',
    },
    execution: `For each bounded tile: ${stageOrder.join(' -> ')}; transient leaf.ro/rd alias, unchanged 384-byte stride and bindings.`,
  } };
}
