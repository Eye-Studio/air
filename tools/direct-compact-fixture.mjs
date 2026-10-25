import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildSplitLightingFixture } from './split-lighting-fixture.mjs';

export async function buildDirectCompactFixture() {
  const { builder, source, lightingBuilder, ray, manifest, tileWGSL } = await loadRayTransport('direct');
  const { builder: selector } = await loadRayTransport('glass');
  const raw = builder.generateDirectContinuations(source, { primaryWater: false });
  const full = lightingBuilder.splitSolarVisibility(lightingBuilder.splitLightingStage(
    builder.createTiledDirectTransport(raw), 'direct'), 'direct');
  const compact = manifest.buildDirectTransportWGSL(ray, { primaryWater: false, pruneStageFunctions: false, maxSpheres: 32 });
  const base = await buildSplitLightingFixture('direct');
  const prelude = base.shaders[0].slice(0, base.shaders[0].indexOf('fn shadeInternal('));
  const external = `
@group(0) @binding(2) var<storage,read> fixtureHits:array<Hit>;
@group(0) @binding(3) var<storage,read_write> fixtureOutput:array<vec4f>;
const waterSurface = array<f32,7>(0,0,0,0,0,0,1.333);
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{return (vec2f(pixel)+.5)/vec2f(dims);}
fn proCameraRay(uv:vec2f,jitter:vec2f,time:f32)->vec3f{return normalize(vec3f(uv-.5,1));}
fn uCamPos()->vec3f{return vec3f(3,4,5);}
fn loadPrimaryHit(pixel:vec2i)->Hit{return fixtureHits[u32(pixel.y)*textureDimensions(gbufHit0).x+u32(pixel.x)];}
fn getPrimarySkyColor(rd:vec3f)->vec3f{return getSkyColor(rd)*2.0;}
fn attenuatePrimaryWater(ro:vec3f,hit:Hit,color:vec3f)->vec3f{return color*vec3f(.9,.8,.7);}
fn directWaterDiagnostics(pixel:DirectContinuationPixel)->vec3f{return vec3f(-100);}
`;
  const common = ['shadeInternal', 'shadeLocalInternal', 'shadeSolarVisibility', 'shadeSolarInternal', 'directStagePrepare',
    'directLightLeaf', 'directSolarVisibilityLight', 'directSolarLight', 'directStageCompose'];
  const shaders = [full, compact].map((graph, variant) => Object.entries(graph.files).map(([file, code]) => {
    const helpers = common.filter(name => code.includes(`fn ${name}(`))
      .map(name => builder.functionRange(code, name).text).join('\n');
    let prefix = prelude;
    if (variant) prefix = 'struct DirectCompactPixel { color:vec3f, solarVisibility:f32, }\n'
      + prefix.replace('array<DirectContinuationPixel>', 'array<DirectCompactPixel>');
    const tile = tileWGSL.replace('@group(2) @binding(1)', '@group(0) @binding(4)');
    const main = builder.functionRange(code, 'directMain').text.replace(
      'textureStore(litColor, pixel, vec4f(lit, 1.0));',
      'fixtureOutput[u32(pixel.y)*dims.x+u32(pixel.x)] = vec4f(lit,1.0);');
    return selector.selectStageModuleSource(prefix + external + tile + helpers
      + '\n@compute @workgroup_size(8,8)\n' + main, 'directMain');
  }));
  const hit = raw.manifest.layouts.Hit;
  const width = 7, height = 3, frames = [];
  for (let frame = 0; frame < 2; frame++) {
    const values = new Float32Array(width * height * hit.stride / 4);
    const offset = name => hit.members.find(m => m.name === name).offset / 4;
    for (let i = 0; i < width * height; i++) {
      const start = i * hit.stride / 4, id = (i + frame * 7) % 21;
      const set = (name, value) => values[start + offset(name)] = value;
      set('t', id % 5 === 0 ? -1 : id % 2 ? 2000 : 2);
      set('emission', id % 7 === 0 ? 2 : 0);
      set('isRing', id % 6 === 0 ? 1 : 0);
      set('isGravityBody', id % 3 === 0 ? 1 : 0);
      set('isCharacter', id % 4 === 0 ? 1 : 0);
      values.set([.2 + id * .03, .4, .6], start + offset('color'));
      values.set([0, id % 2 ? -1 : 1, 0], start + offset('normal'));
    }
    frames.push([...new Uint32Array(values.buffer)]);
  }
  return { shaders, strides: [816,16], width, height, frames, scope:
    'Actual Direct stage entries/shade functions, deterministic external light/primary inputs; partial tiles and reused poison scratch, not full scene equivalence.' };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  writeFileSync(process.argv[2], JSON.stringify(await buildDirectCompactFixture()), { flag: 'wx' });
}
