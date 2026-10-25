import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

export async function buildLeafLightingFixture(kind) {
  if (!['direct', 'glass', 'specular'].includes(kind)) throw Error('Unknown leaf family');
  const { builder, result } = await loadRayTransport(kind);
  const glass = kind === 'glass', direct = kind === 'direct', title = kind[0].toUpperCase()+kind.slice(1);
  const layouts = result.manifest.layouts;
  const member = (type, name) => layouts[type].members.find(field => field.name === name).offset;
  const pixelType = `${title}ContinuationPixel`, parentType = `${title}ContinuationParent`;
  const leafType = `${title}ContinuationLeaf`, baseType = glass ? 'GlassStagePixel' : `${title}StageBase`;
  const parentStart = member(pixelType, glass ? 'parents' : 'parent');
  const leafStart = member(parentType, 'leaves'), leafStride = layouts[leafType].stride;
  const count = glass ? 48 : 12, slots = glass ? 12 : 4, lanes = direct ? 1 : slots, stride = layouts[pixelType].stride;
  const initial = new Uint32Array(count * stride / 4);
  for (let i = 0; i < initial.length; i++) initial[i] = i % 2 ? 0x7fc01234 : 0x42f60000;
  const f = new Float32Array(initial.buffer), expected = initial.slice();
  const ef = new Float32Array(expected.buffer), witnesses = new Uint32Array(count * slots);
  const set = (offset, value) => { f[offset / 4] = value; ef[offset / 4] = value; };
  for (let i = 0; i < count; i++) {
    const origin = i * stride, active = i % 3 !== 0, base = member(pixelType, 'base');
    if (direct) {
      set(origin + base + member(baseType, 'modeSky'), !active || i%4===0 ? 1 : 0);
      set(origin + base + member(baseType, 'modeRing'), active && i%4===1 ? 1 : 0);
    } else if (glass) set(origin + base + member(baseType, 'isGlass'), active ? 1 : 0);
    else {
      set(origin + member(pixelType, 'isSpecular'), active ? 1 : 0);
      set(origin + base + member(baseType, 'applyReflection'), i % 4 ? 1 : 0);
    }
    const legCount = glass ? Math.floor(i / 3) % 4 : 1;
    if (active && glass) set(origin + base + member(baseType, 'legCount'), legCount);
    if (!active || (!glass && i % 4 === 0) || (direct && i%4===1)) continue;
    for (let leg = 0; leg < legCount; leg++) {
      const parent = origin + parentStart + leg * layouts[parentType].stride;
      const water = (i + leg) % 2 === 0, rays = 1 + Math.floor(i / 2) % 2;
      set(direct ? origin + base + member(baseType, 'modeWater') : parent + member(parentType, 'waterMode'), water ? 1 : 0);
      set(parent + member(parentType, 'rayCount'), rays);
      for (let leaf = 0; leaf < (water ? rays * 2 : 1); leaf++) {
        const at = parent + leafStart + leaf * leafStride;
        const witness = i * slots + leg * 4 + leaf;
        witnesses[witness] = 1;
        set(at + member(leafType, 'hit') + member('Hit', 'sphereId'), witness);
        for (let channel = 0; channel < 3; channel++) {
          const value = witness * 4 + channel + 1;
          set(at + member(leafType, 'hit') + member('Hit', 'color') + channel * 4, value);
          ef[(at + member(leafType, 'color')) / 4 + channel] = value;
        }
      }
    }
  }
  const raw = result.files[`${kind}-lighting.wgsl`];
  const declarations = Object.keys(layouts).map(name => {
    const match = raw.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`));
    if (!match) throw Error(`Missing fixture ABI ${name}`);
    return match[0];
  }).join('\n');
  const shader = `${declarations}
@group(0) @binding(0) var<storage,read_write> ${kind}StageRecords: array<${pixelType}>;
@group(0) @binding(1) var<storage,read_write> witnesses: array<atomic<u32>>;
@group(0) @binding(2) var gbufHit0: texture_2d<f32>;
fn proPixelCoord(gid:vec3u)->vec2i { return vec2i(gid.xy); }
fn ${glass ? 'continuationLight' : `${kind}LightLeaf`}(leaf:${leafType},waterMode:bool)->vec3f {
  atomicAdd(&witnesses[u32(leaf.hit.sphereId)],1u);
  return leaf.hit.color;
}
@compute @workgroup_size(8,8)
${builder.functionRange(raw, `${kind}Main`).text}`;
  return { kind, shader, entry: `${kind}Main`, count, lanes, slots, stride,
    initial: [...initial], expected: [...expected], witnesses: [...witnesses],
    scope: 'Actual production lighting entry/record ABI and concurrent ownership only; deterministic leaf-light stub, not physical shading or image equivalence.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const output = process.argv[2];
  if (!output) throw Error('Usage: leaf-lighting-fixture.mjs <fresh-output.json>');
  writeFileSync(output, JSON.stringify(await Promise.all(['glass', 'specular'].map(buildLeafLightingFixture))), { flag: 'wx' });
}
