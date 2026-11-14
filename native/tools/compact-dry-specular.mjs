/** Isolated native Lab ABI probe. No shared shader factory or arithmetic changes. */
const files = ['prepare', 'expand', 'lighting', 'solar-lighting', 'compose']
  .map(stage => `specular-${stage}.wgsl`);
const removed = new Set(['camPos', 'rd', 'primaryHit']);
const normalize = source => source.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');
const fields = record => record.members.map(({ name, type }) => ({ name, type }));
const preparePolicy = `fn specularStagePrepare(camPos: vec3f, rd: vec3f, hit: Hit, baseColor: vec3f) -> SpecularStageBase {
  var record: SpecularStageBase;
  record.baseColor = baseColor;
  record.primaryHit = hit;
  record.camPos = camPos;
  record.rd = rd;
  record.applyReflection = 0.0;
  record.useShaded = u.flags1.z;
  record.mixFactor = reflectionMixFactor(hit, rd);
  if (hit.reflectivity < 0.01 || u.flags0.w < 0.5) {
    return record;
  }
  if (u.flags1.y > 0.5 && hit.roughness > 0.02 && hit.roughness < 0.5) {
    return record;
  }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit.t);
  if (reflectionFade < 0.001) {
    return record;
  }
  let reflDir = reflect(rd, hit.normal);
  let reflOrigin = camPos + rd * hit.t + hit.normal * 0.01;

  record.reflDir = reflDir;
  record.reflOrigin = reflOrigin;
  record.reflectionFade = reflectionFade;
  record.applyReflection = 1.0;
  return record;
}`;
const reflection = `fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  let base = pixel.base;
  var color = pixel.leaf.color;
  color = attenuatePrimaryWater(base.reflOrigin, pixel.leaf.hit, color);
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);
}`;
export const DRY_COMPACT_REFLECTION = `fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  return pixel.leaf.color;
}`;
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Dry compact source contract drift');
  return source.replace(before, after);
}

export function compactDrySpecular(graph, { params, builder }) {
  const manifest = graph?.manifest;
  if (params?.worldGeometry !== false || params?.primaryWater !== false || params?.dryWaterSource !== true
      || params.maxSpheres !== 32 || manifest?.bytesPerPixel !== 384
      || manifest.recordType !== 'SpecularCompactPixel' || manifest.primaryWater !== false
      || manifest.shadowQueries || manifest.apertureSampleABI || manifest.dryCompactBase
      || manifest.entryPoint !== 'specularMain' || manifest.tileABI?.bytes !== 16
      || manifest.stageOrder?.join() !== 'prepare,expand,lighting,solarLighting,compose'
      || Object.keys(graph.files || {}).join() !== files.join()) {
    throw Error('Expected canonical dry-source Lab compact384 graph');
  }
  const original = manifest.layouts;
  if (Object.keys(original || {}).join() !== 'Hit,SpecularStageBase,SpecularContinuationLeaf,SpecularContinuationParent,SpecularContinuationPixel,SpecularCompactPixel'
      || original.SpecularStageBase.stride !== 192 || original.SpecularContinuationLeaf.stride !== 176
      || original.SpecularContinuationPixel.stride !== 1024 || original.SpecularCompactPixel.stride !== 384) {
    throw Error('Unexpected dry compact layout contract');
  }
  const baseFields = fields(original.SpecularStageBase);
  if (baseFields.map(field => `${field.name}:${field.type}`).join() !==
      'applyReflection:f32,reflectionFade:f32,mixFactor:f32,useShaded:f32,camPos:vec3f,rd:vec3f,reflOrigin:vec3f,reflDir:vec3f,primaryHit:Hit,baseColor:vec3f') {
    throw Error('Unexpected Specular base fields');
  }
  const types = {
    f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 },
    vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 },
  };
  const layouts = {};
  for (const [name, old] of Object.entries(original)) {
    // Authenticate the old metadata too; arbitrary input offsets cannot be trusted.
    const oldTypes = { ...types, ...original };
    for (const field of fields(old)) {
      const array = /^array<(\w+), (\d+)>$/.exec(field.type);
      if (array) {
        const element = original[array[1]];
        oldTypes[field.type] = { size: element.stride * Number(array[2]), alignment: element.alignment };
        const current = layouts[array[1]];
        types[field.type] = { size: current.stride * Number(array[2]), alignment: current.alignment };
      }
    }
    if (JSON.stringify(builder.layout(fields(old), oldTypes)) !== JSON.stringify(old)) {
      throw Error(`Invalid original layout ${name}`);
    }
    const next = builder.layout(name === 'SpecularStageBase'
      ? baseFields.filter(field => !removed.has(field.name)) : fields(old), types);
    layouts[name] = types[name] = next;
  }
  if (layouts.SpecularStageBase.stride !== 64 || layouts.SpecularCompactPixel.stride !== 256
      || layouts.SpecularContinuationPixel.stride !== 896
      || layouts.SpecularCompactPixel.members.find(field => field.name === 'leaf').offset !== 80
      || JSON.stringify(layouts.Hit) !== JSON.stringify(original.Hit)
      || JSON.stringify(layouts.SpecularContinuationLeaf) !== JSON.stringify(original.SpecularContinuationLeaf)) {
    throw Error('Unexpected reduced dry compact ABI');
  }
  const output = {};
  for (const file of files) {
    let source = graph.files[file];
    const expectedBaseReferences = [3, 2, 1, 1, 2][files.indexOf(file)];
    if ((source.match(/\.base\b/g) || []).length !== expectedBaseReferences) {
      throw Error(`Unexpected base consumer in ${file}`);
    }
    if (!source.includes('fn waterContains(p: vec3f) -> bool { return false; }') && file === files[4]) {
      throw Error('Dry Compose water identity not certified');
    }
    // Every declared aggregate must agree with its authenticated typed layout.
    for (const [name, old] of Object.entries(original)) {
      const declarations = [...source.matchAll(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`, 'g'))];
      if (declarations.length !== 1
          || normalize(declarations[0][0]) !== normalize(builder.declaration(name, fields(old)))) {
        throw Error(`Unexpected ${file} declaration ${name}`);
      }
      if (name === 'SpecularStageBase') {
        source = source.replace(declarations[0][0], builder.declaration(name, fields(layouts[name])).trimEnd());
      }
    }
    if (file === files[0]) {
      if (builder.functionRange(source, 'specularStagePrepare').text !== preparePolicy) {
        throw Error('Unexpected Prepare base consumer or equation');
      }
      for (const name of removed) source = once(source, `  record.${name} = ${name === 'primaryHit' ? 'hit' : name};\n`, '');
    }
    if (file === files[4]) source = once(source, reflection, DRY_COMPACT_REFLECTION);
    let typedConsumers = source.replace(/struct\s+\w+\s*\{[^}]*\};?/g, '');
    if (file === files[0]) {
      typedConsumers = once(typedConsumers,
        'fn specularStagePrepare(camPos: vec3f, rd: vec3f, hit: Hit, baseColor: vec3f) -> SpecularStageBase {', 'PREPARE');
      typedConsumers = once(typedConsumers, '  var record: SpecularStageBase;', '');
    }
    if (/\bSpecularStageBase\b/.test(typedConsumers)) {
      throw Error(`Unexpected typed base consumer in ${file}`);
    }
    // Catch both direct and aliased new consumers after the certified removals.
    // Remaining .rd accesses belong only to the unchanged continuation leaf.
    if (/\.\s*(camPos|primaryHit)\b/.test(source)
        || [...source.matchAll(/\b(\w+)\s*\.\s*rd\b/g)].some(match => match[1] !== 'leaf')) {
      throw Error(`Unexpected removed-field consumer in ${file}`);
    }
    output[file] = source;
  }
  return { ...graph, files: output, manifest: { ...manifest, dryCompactBase: true,
    bytesPerPixel: 256, layouts,
    memoryExamples: manifest.memoryExamples.map(({ width, height }) => ({ width, height,
      bytes: width * height * 256, MiB: width * height * 256 / 1048576 })),
  } };
}
