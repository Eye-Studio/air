import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { roughReflectionClassifierWGSL, roughReflectionReconstructionWGSL } from '../shaders/webgpu/rough-reflection-rate.mjs';

export async function buildRoughReflectionFixture() {
  const { manifest, ray } = await loadRayTransport('specular');
  const graph = manifest.buildSpecularTransportWGSL(ray, { primaryWater: false, maxSpheres: 32 });
  const source = graph.files['specular-compose.wgsl'];
  const layouts = graph.manifest.layouts;
  const stride = layouts.SpecularCompactPixel.stride;
  const offset = (type, name) => layouts[type].members.find(member => member.name === name).offset;
  const baseOffset = offset('SpecularCompactPixel', 'base');
  const hitOffset = baseOffset + offset('SpecularStageBase', 'primaryHit');
  const leafOffset = offset('SpecularCompactPixel', 'leaf');
  const structs = ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']
    .map(name => source.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`))?.[0] || (() => { throw Error(name); })()).join('\n');
  const declarations = `${structs}
struct GlassTileParams { origin:vec2u, extent:vec2u }
@group(0) @binding(0) var<storage,read_write> specularStageRecords:array<SpecularCompactPixel>;
@group(0) @binding(1) var<uniform> glassTile:GlassTileParams;
@group(0) @binding(2) var<storage,read_write> output:array<vec4f>;
`;
  const writer = declarations + roughReflectionClassifierWGSL + `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3u) {
  let i=gid.x;
  if(i>=arrayLength(&specularStageRecords)){return;}
  if(roughReflectionOwner(i)!=i){return;}
  let x=f32(i);
  specularStageRecords[i].leaf.color=vec3f(x*x*.001, f32(i%7u)*.13, .2+x*.01);
}`;
  const compose = declarations + roughReflectionClassifierWGSL + roughReflectionReconstructionWGSL + `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid:vec3u) {
  let i=gid.x;
  if(i>=arrayLength(&specularStageRecords)){return;}
  output[i]=vec4f(roughReflectionReconstructedPixel(i).leaf.color,f32(roughReflectionOwner(i)));
}`;
  const cases = [];
  for (const [width, height, missing] of [[1, 1, 0], [3, 7, 0], [4, 4, 0], [7, 9, 0], [8, 8, 0], [17, 13, 0], [8, 8, 5]]) {
    const capacity = width * height - missing;
    const frames = [];
    for (let frame = 0; frame < 2; frame++) {
      const hits = Array.from({ length: capacity }, (_, i) => {
        const x = i % width, y = Math.floor(i / width);
        const feature = (x + y * 3 + frame * 5) % 43;
        return { t: feature === 23 ? 12 : 10, roughness: feature === 3 ? .1 : .8,
          reflectivity: feature === 41 ? .04 : .03,
          isCharacter: feature === 31 ? 0 : 1, sphereId: feature === 29 ? 0 : -1,
          isGravityBody: feature === 37 ? 1 : 0,
          isSpecular: feature === 5 ? 0 : 1, applyReflection: feature === 2 ? 0 : 1,
          isRing: feature === 7 ? 1 : 0, isWater: feature === 11 ? 1 : 0,
          emission: feature === 13 ? 1 : 0, normal: feature === 17 ? [1, 0, 0] : [0, 1, 0],
          useShaded: feature === 19 ? 1 : 0 };
      });
      const eligible = i => i < capacity && hits[i].isSpecular > .5 && hits[i].applyReflection > .5
        && (hits[i].isCharacter > .5 || hits[i].sphereId >= 0)
        && (hits[i].isCharacter < .5 || hits[i].reflectivity <= .035)
        && hits[i].roughness >= .65 && hits[i].roughness <= 1
        && hits[i].t > 0 && hits[i].t < 1e12
        && !hits[i].isRing && !hits[i].isWater && !hits[i].emission;
      const compatible = (a, b) => a.useShaded === b.useShaded
        && a.isCharacter === b.isCharacter && a.sphereId === b.sphereId && a.isGravityBody === b.isGravityBody
        && Math.abs(a.reflectivity - b.reflectivity) <= .002 && Math.abs(a.roughness - b.roughness) <= .03
        && Math.abs(a.t - b.t) <= Math.max(.002, a.t * .005)
        && a.normal.reduce((sum, v, k) => sum + v * b.normal[k], 0) >= .999;
      const owner = i => {
        if (width < 4 || height < 4 || !eligible(i)) return i;
        const x = i % width, y = Math.floor(i / width), qx = x - x % 2, qy = y - y % 2;
        if (y >= height || qx + 3 >= width || qy + 3 >= height) return i;
        const leader = qy * width + qx;
        for (const n of [leader, leader + 1, leader + width, leader + width + 1]) {
          if (!eligible(n) || !compatible(hits[leader], hits[n])) return i;
        }
        return leader;
      };
      const color = i => [i * i * .001, (i % 7) * .13, .2 + i * .01];
      const expected = [];
      let followers = 0;
      for (let i = 0; i < capacity; i++) {
        const leader = owner(i);
        if (leader === i) { expected.push(...color(i), i); continue; }
        followers++;
        const x = i % width, y = Math.floor(i / width), qx = x - x % 2, qy = y - y % 2;
        const fx = (x - qx) / 2, fy = (y - qy) / 2;
        const sum = [0, 0, 0]; let total = 0;
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
          const n = (qy + dy * 2) * width + qx + dx * 2;
          const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
          if (!weight || !eligible(n) || !compatible(hits[i], hits[n])) continue;
          color(n).forEach((v, k) => { sum[k] += v * weight; }); total += weight;
        }
        expected.push(...(total ? sum.map(v => v / total) : color(leader)), leader);
      }
      const records = new Float32Array(capacity * stride / 4);
      const put = (i, byte, value) => records.set(Array.isArray(value) ? value : [value], (i * stride + byte) / 4);
      hits.forEach((hit, i) => {
        put(i, offset('SpecularCompactPixel', 'isSpecular'), hit.isSpecular);
        put(i, baseOffset + offset('SpecularStageBase', 'applyReflection'), hit.applyReflection);
        put(i, baseOffset + offset('SpecularStageBase', 'useShaded'), hit.useShaded);
        for (const [name, value] of Object.entries(hit)) if (!['useShaded', 'isSpecular', 'applyReflection'].includes(name)) put(i, hitOffset + offset('Hit', name), value);
      });
      frames.push({ records: [...new Uint32Array(records.buffer)], expected, followers });
    }
    cases.push({ width, height, capacity, frames });
  }
  return { shaders: [writer, compose], stride, headerBytes: leafOffset, cases,
    scope: 'Actual classifier/reconstruction and production structs; synthetic radiance, not five-stage transport, image quality or FPS acceptance.' };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  writeFileSync(process.argv[2], JSON.stringify(await buildRoughReflectionFixture()), { flag: 'wx' });
}
