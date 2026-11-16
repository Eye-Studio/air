// OFF pure transform. Resource ownership and runtime admission remain external.
import {batchDirectLocalEmitters} from './direct-local-emitter-batch.mjs';

function once(source, before, after) {
  if (!before || source.split(before).length !== 2) throw Error('Emitter pairs source drift');
  return source.replace(before, after);
}

export function pairDirectLocalEmitters(graph, options = {}) {
  const {functionRange, selectStageModuleSource} = options;
  if (typeof functionRange !== 'function' || typeof selectStageModuleSource !== 'function')
    throw TypeError('Emitter pairs require the canonical WGSL selector');
  // Reuse pinned LEGACY admission only; never consume E9 expanded source,
  // manifest, allocation or execution. Suppress its unused module selection.
  batchDirectLocalEmitters(graph, {functionRange, selectStageModuleSource:() => ''});
  const m = graph.manifest;
  if (m.shadowQueries.emitters === 1) return graph;
  if (m.emitterPairs) throw Error('Emitter pairs repeated transform');
  const files = {};
  for (const [file, source] of Object.entries(graph.files)) {
    const original = functionRange(source, 'directMain').text;
    const isLane = /-(body|character)\.wgsl$/.test(file);
    const local = file.startsWith('direct-shadow-');
    const perRecord = local || file === 'direct-prepare.wgsl';
    let main = once(original, '  let recordIndex = glassTileRecordIndex(gid);',
      `  let logicalRecord = glassTileRecordIndex(gid);
  let recordCapacity = arrayLength(&directStageRecords);
  if (logicalRecord >= recordCapacity / 2u) { return; }
  let baseRecord = logicalRecord * 2u;
${perRecord ? `  let pairRecord = ${isLane ? 'gid.z / 5u' : 'gid.z'};
  if (pairRecord >= 2u) { return; }
  let recordIndex = baseRecord + pairRecord;` : `  if (gid.z != 0u) { return; }
  let recordIndex = baseRecord;`}`);
    if (file === 'direct-prepare.wgsl') {
      main = once(main, 'DirectCompactPixel(color, 1.0, 0u,', 'DirectCompactPixel(color, 1.0, pairRecord,');
    }
    if (isLane) {
      main = once(main, '  let lane = gid.z;',
        `  if (directStageRecords[recordIndex].emitter >= 9u) { return; }
  let lane = gid.z % 5u;`);
    }
    const invalid = '  if (emitter >= 9u) { directStageRecords[recordIndex].queryError = 1u; return; }';
    if (file === 'direct-shadow-prepare.wgsl') {
      main = once(main, invalid + '\n', '');
      main = once(main, '  let emitter = directStageRecords[recordIndex].emitter;',
        `  let emitter = directStageRecords[recordIndex].emitter;
  if (emitter >= 9u) { return; }`);
    }
    if (file === 'direct-shadow-reduce.wgsl') {
      main = once(main, invalid, '  if (emitter >= 9u) { return; }');
      if (main.split('directStageRecords[recordIndex].visibility[emitter]').length !== 3
          || main.split('directStageRecords[recordIndex].emitter = emitter + 1u;').length !== 3)
        throw Error('Emitter pairs reducer source drift');
      // Two invocations publish different scalar elements. Never load/store the
      // whole base record here: its other fields belong to the even invocation.
      main = main.replaceAll('directStageRecords[recordIndex].visibility[emitter]',
        'directStageRecords[baseRecord].visibility[emitter]')
        .replaceAll('directStageRecords[recordIndex].emitter = emitter + 1u;',
          'directStageRecords[recordIndex].emitter = emitter + 2u;');
    }
    if (file === 'direct-lighting.wgsl') {
      main = once(main, `  if (directStageRecords[recordIndex].emitter != 9u || directStageRecords[recordIndex].queryError != 0u) {
    directStageRecords[recordIndex].color = vec3f(0.0); return;
  }`, `  for (var r = 0u; r < 2u; r++) {
    let expectedEmitter = select(10u, 9u, r == 1u);
    if (directStageRecords[baseRecord + r].emitter != expectedEmitter
        || directStageRecords[baseRecord + r].preparedEmitter != 0u
        || directStageRecords[baseRecord + r].queryError != 0u) {
      directStageRecords[recordIndex].color = vec3f(0.0); return;
    }
  }`);
    }
    files[file] = selectStageModuleSource(once(source, original, main), 'directMain');
  }
  const localStages = ['directShadowPrepare', 'directShadowBody', 'directShadowCharacter',
    'directShadowBody', 'directShadowReduce'];
  const executionStageIds = ['directPrepare', ...Array.from({length:5}, () => localStages).flat(),
    'directLighting', 'directSolarVisibility', 'directSolarLighting', 'directCompose'];
  return {...graph, files, manifest:{...structuredClone(m),
    bytesPerRecord:240, recordsPerPixel:2, bytesPerPixel:480,
    emitterPairs:{version:1, rounds:5, legacyRecordABI:true},
    stageCatalog:Array.from(m.stageCatalog, stage => ({...stage,
      workgroupsZ:stage.id === 'directPrepare' || stage.id === 'directShadowPrepare'
        || stage.id === 'directShadowReduce' ? 2
        : /Body|Character/.test(stage.id) ? 10 : 1})),
    executionStageIds,
    stageOrder:executionStageIds.map(id => id.slice(6).replace(/^./, c => c.toLowerCase())),
    memoryExamples:Array.from(m.memoryExamples, ({width, height}) => ({width, height,
      bytes:width * height * 480, MiB:width * height * 480 / 1048576})),
    execution:'Prepare two records; five rounds of paired producer -> body -> character -> body -> reduce; ordered local accumulation -> solar visibility -> solar color -> compose.',
  }};
}
