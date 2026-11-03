// Explicit dry-Specular sampling experiment. No host/default selection here.
const stages = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];

export const roughReflectionClassifierWGSL = `
fn roughReflectionEligible(index: u32) -> bool {
  if (index >= arrayLength(&specularStageRecords)) { return false; }
  if (!(specularStageRecords[index].isSpecular > 0.5
    && specularStageRecords[index].base.applyReflection > 0.5)) { return false; }
  let hit = specularStageRecords[index].base.primaryHit;
  // Generic boxes/planes have no stable object ID in Hit; keep them full-rate.
  return (hit.isCharacter > 0.5 || hit.sphereId >= 0.0)
    && (hit.isCharacter < 0.5 || hit.reflectivity <= 0.035)
    && hit.isRing < 0.5 && hit.isWater < 0.5 && hit.emission == 0.0
    && hit.t > 0.0 && hit.t < 1e12 && hit.roughness >= 0.65 && hit.roughness <= 1.0
    && abs(dot(hit.normal, hit.normal) - 1.0) <= 0.01;
}

fn roughReflectionCompatible(a: Hit, b: Hit) -> bool {
  return a.isCharacter == b.isCharacter && a.sphereId == b.sphereId
    && a.isGravityBody == b.isGravityBody
    && abs(a.reflectivity - b.reflectivity) <= 0.002
    && abs(a.roughness - b.roughness) <= 0.03
    && abs(a.t - b.t) <= max(0.002, a.t * 0.005)
    && dot(a.normal, b.normal) >= 0.999;
}

fn roughReflectionOwner(index: u32) -> u32 {
  let extent = glassTile.extent;
  if (extent.x < 4u || extent.y < 4u) { return index; }
  let p = vec2u(index % extent.x, index / extent.x);
  if (any(p >= extent)) { return index; }
  if (!roughReflectionEligible(index)) { return index; }
  let quad = p & vec2u(0xfffffffeu);
  // Forward lattice interpolation must never read another tile or a stale tail.
  if (quad.x + 3u >= extent.x || quad.y + 3u >= extent.y) { return index; }
  let owner = quad.y * extent.x + quad.x;
  if (!roughReflectionEligible(owner)) { return index; }
  let base = specularStageRecords[owner].base;
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let neighbor = (quad.y + y) * extent.x + quad.x + x;
      if (!roughReflectionEligible(neighbor)) { return index; }
      let other = specularStageRecords[neighbor].base;
      if (base.useShaded != other.useShaded
        || !roughReflectionCompatible(base.primaryHit, other.primaryHit)) { return index; }
    }
  }
  return owner;
}
`;

export const roughReflectionReconstructionWGSL = `
fn roughReflectionReconstructedPixel(index: u32) -> SpecularCompactPixel {
  var pixel = specularStageRecords[index];
  let owner = roughReflectionOwner(index);
  if (owner == index) { return pixel; }
  // A skipped follower has no valid leaf. The qualified leader always does.
  pixel.leaf = specularStageRecords[owner].leaf;
  let extent = glassTile.extent;
  let p = vec2u(index % extent.x, index / extent.x);
  let quad = p & vec2u(0xfffffffeu);
  let f = vec2f(p - quad) * 0.5;
  var color = vec3f(0.0);
  var total = 0.0;
  for (var y = 0u; y < 2u; y++) {
    for (var x = 0u; x < 2u; x++) {
      let weight = select(1.0 - f.x, f.x, x == 1u) * select(1.0 - f.y, f.y, y == 1u);
      let tap = quad + vec2u(x, y) * 2u;
      if (!(weight > 0.0) || any(tap >= extent)) { continue; }
      let neighbor = tap.y * extent.x + tap.x;
      if (!roughReflectionEligible(neighbor)) { continue; }
      let base = specularStageRecords[neighbor].base;
      if (base.useShaded != pixel.base.useShaded
        || !roughReflectionCompatible(pixel.base.primaryHit, base.primaryHit)) { continue; }
      let sample = specularStageRecords[neighbor].leaf.color;
      if (!all(abs(sample) < vec3f(1e20))) { continue; }
      color += sample * weight;
      total += weight;
    }
  }
  if (total > 0.0) { pixel.leaf.color = color / total; }
  return pixel;
}
`;

export function applyRoughReflectionRate(graph, functionRange) {
  if (typeof functionRange !== 'function' || !graph?.files
    || Object.keys(graph.files).join() !== stages.join()
    || graph.manifest?.recordType !== 'SpecularCompactPixel'
    || graph.manifest.primaryWater !== false || graph.manifest.bytesPerPixel !== 384
    || !graph.manifest.tileABI || graph.manifest.roughReflectionRate) {
    throw Error('Expected unmodified dry compact five-stage Specular graph');
  }
  const files = { ...graph.files };
  const eligible = '  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
  for (const name of stages.slice(1)) {
    const source = files[name];
    if (/\broughReflection/.test(source)) throw Error('Rough reflection identifier collision');
    const range = functionRange(source, 'specularMain');
    if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end > source.length
      || typeof range.text !== 'string' || !range.text.startsWith('fn specularMain(')
      || range.text !== source.slice(range.start, range.end)
      || (source.match(/\bfn specularMain\(/g) || []).length !== 1) {
      throw Error('Rough reflection entry range drift');
    }
    let main = range.text;
    if (name === stages[4]) {
      const call = 'specularCompactMix(specularStageRecords[recordIndex])';
      if (main.split(call).length !== 2) throw Error('Rough reflection composition policy drift');
      main = main.replace(call, 'specularCompactMix(roughReflectionReconstructedPixel(recordIndex))');
    } else {
      if (main.split(eligible).length !== 2) throw Error('Rough reflection eligibility policy drift');
      main = main.replace(eligible, eligible + '\n  if (roughReflectionOwner(recordIndex) != recordIndex) { return; }');
    }
    const attributes = source.lastIndexOf('@compute', range.start);
    if (attributes < 0 || !/^@compute\s+@workgroup_size\(8,\s*8\)\s*$/.test(source.slice(attributes, range.start))) {
      throw Error('Rough reflection entry attributes drift');
    }
    files[name] = source.slice(0, attributes) + roughReflectionClassifierWGSL
      + (name === stages[4] ? roughReflectionReconstructionWGSL : '')
      + source.slice(attributes, range.start) + main + source.slice(range.end);
  }
  return { ...graph, files, manifest: { ...graph.manifest, roughReflectionRate: 'coherent-2x2-experimental',
    approximation: 'Reconstruct final reflected RGB on rough identified surfaces; no hit/depth/normal reconstruction. Quality/cost unaccepted.' } };
}
