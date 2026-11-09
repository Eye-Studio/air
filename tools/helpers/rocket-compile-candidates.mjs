// Rejected cold-compile candidates: tools-only, never a renderer default.
export function installRocketCompileCandidates(window) {
  function replaceOne(source, before, after) {
    if (!before || source.split(before).length !== 2) throw Error('Compile candidate seam drift');
    return source.replace(before, after);
  }
  function splitDirectLineLighting(graph) {
    const files = graph?.files, localFile = 'direct-lighting.wgsl';
    if (!files?.[localFile] || graph.manifest?.recordType !== 'DirectCompactPixel'
        || graph.manifest?.bytesPerPixel !== 16 || graph.manifest?.primaryWater !== false)
      throw Error('Finite-light split requires dry compact Direct');
    const range = window.EngineGlassTransportBuilder.functionRange;
    const source = files[localFile], shade = range(source, 'shadeLocalInternal').text;
    const start = shade.indexOf('  if (lineLightCount() > 0) {');
    if (start < 0) throw Error('Finite-light accumulation boundary missing');
    let end = shade.indexOf('{', start) + 1, depth = 1;
    for (; depth && end < shade.length; end++) {
      if (shade[end] === '{') depth++;
      if (shade[end] === '}') depth--;
    }
    if (depth) throw Error('Finite-light accumulation boundary malformed');
    const block = shade.slice(start, end);
    const helper = `fn directFiniteLight(ro:vec3f,rd:vec3f,hit:Hit)->vec3f {
  if (hit.emission > 0.001) { return vec3f(0.0); }
  let pos = ro + rd * hit.t;
  let allowMainShadows = 1.0;
  var outCol = vec3f(0.0);
${block}
  return outCol;
}`;
    const localShade = replaceOne(shade, 'allowPlayerShadows: f32)', 'allowPlayerShadows: f32, lineColor: vec3f)')
      .replace(block, '  outCol = outCol + lineColor;');
    const main = range(source, 'directMain').text;
    const call = 'directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);';
    const localMain = replaceOne(main, call,
      'directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0, directStageRecords[recordIndex].lineColor.rgb);');
    const lineMain = replaceOne(main, call,
      'directStageRecords[recordIndex].lineColor = vec4f(directFiniteLight(camPos, rd, hit), 0.0);');
    const output = {};
    for (const [name, code] of Object.entries(files)) {
      let next = code;
      const struct = next.match(/struct DirectCompactPixel\s*\{[^}]*\}/)?.[0];
      if (!struct || /lineColor/.test(struct)) throw Error('Compact finite-light scratch collision');
      next = replaceOne(next, struct, struct.replace('}', '  lineColor: vec4f,\n}'));
      if (name === 'direct-prepare.wgsl') next = replaceOne(next,
        'DirectCompactPixel(color, 1.0)', 'DirectCompactPixel(color, 1.0, vec4f(0.0))');
      if (name === localFile) {
        output['direct-line-lighting.wgsl'] = replaceOne(next, main, lineMain) + '\n' + helper;
        next = replaceOne(replaceOne(next, shade, localShade), main, localMain);
      }
      output[name] = next;
    }
    const layout = window.EngineGlassTransportBuilder.layout([
      {name:'color',type:'vec3f'},{name:'solarVisibility',type:'f32'},{name:'lineColor',type:'vec4f'},
    ], {vec3f:{size:12,alignment:16},f32:{size:4,alignment:4},vec4f:{size:16,alignment:16}});
    return {...graph,files:output,manifest:{...graph.manifest,bytesPerPixel:layout.stride,
      layouts:{...graph.manifest.layouts,DirectCompactPixel:layout},stages:Object.keys(output),
      stageOrder:['prepare','lineLighting','lighting','solarVisibility','solarLighting','compose'],
      memoryExamples:graph.manifest.memoryExamples.map(({width,height})=>({width,height,
        bytes:width*height*layout.stride,MiB:width*height*layout.stride/1048576})),
      execution:'For each tile: prepare -> finite line irradiance -> local -> solar visibility -> solar color -> compose. Same immutable scene and scalar light contribution; no new binding.',
    }};
  }
  function loopLineLightSamples(source) {
    const before = `      let q0 = a + ba * 0.18;
      let q1 = a + ba * 0.50;
      let q2 = a + ba * 0.82;
      visibility = (lineLightSampleVisibility(pos, normal, q0) +
        lineLightSampleVisibility(pos, normal, q1) +
        lineLightSampleVisibility(pos, normal, q2)) / 3.0;`;
    if (!source.includes('fn lineLightIrradiance(')) return source;
    if (source.split(before).length !== 2) throw Error('Finite line sample loop boundary changed');
    return source.replace(before, `      let positions = array<f32, 3>(0.18, 0.50, 0.82);
      var sum = 0.0;
      for (var sampleIndex = 0u; sampleIndex < 3u; sampleIndex++) {
        sum += lineLightSampleVisibility(pos, normal, a + ba * positions[sampleIndex]);
      }
      visibility = sum / 3.0;`);
  }
  window.EngineLightingStageBuilder = {...window.EngineLightingStageBuilder,splitDirectLineLighting};
  window.EngineShaderChunks.webgpuRay.loopLineLightSamples=loopLineLightSamples;
}
