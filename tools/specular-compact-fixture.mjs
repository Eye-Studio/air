import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildSplitLightingFixture } from './split-lighting-fixture.mjs';
import { splitSpecularSolarVisibility, splitSpecularSkyStage } from './candidates/specular-solar-splits.mjs';

export async function buildSpecularCompactFixture({ solarVisibility = false, skySplit = false } = {}) {
  const { builder, source, lightingBuilder, ray, manifest, tileWGSL } = await loadRayTransport('specular');
  const { builder: selector } = await loadRayTransport('glass');
  const raw = builder.generateSpecularContinuations(source, { primaryWater: false });
  const full = lightingBuilder.splitLightingStage(builder.createTiledSpecularTransport(raw), 'specular');
  const compact = manifest.buildSpecularTransportWGSL(ray, { primaryWater: false, pruneStageFunctions: false, maxSpheres: 32 });
  if (solarVisibility) {
    // Preserve the closed split experiment's original leaf, not a new variant
    // of the production fusion. Ordinary full/compact fixtures stay current.
    const historical = builder.functionRange(raw.helpersWGSL, 'specularLightLeaf').text
      .replace('fn specularLightLeaf(', 'fn specularSolarLight(')
      .replace('shadeInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows)',
        'shadeSolarInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows, leaf.color)');
    const file = 'specular-solar-lighting.wgsl';
    const current = builder.functionRange(compact.files[file], 'specularSolarLight');
    compact.files[file] = compact.files[file].slice(0, current.start) + historical + compact.files[file].slice(current.end);
  }
  const base = await buildSplitLightingFixture('specular');
  let prelude = base.shaders[0].slice(0, base.shaders[0].indexOf('fn shadeInternal('));
  prelude = prelude.replace('struct FixtureUniforms {', 'struct FixtureUniforms { flags0:vec4f, params0:vec4f,')
    .replace('const u=FixtureUniforms(', 'const u=FixtureUniforms(vec4f(0,0,0,1),vec4f(140,0,0,0),');
  const external = `
@group(0) @binding(2) var<storage,read> fixtureHits:array<Hit>;
@group(0) @binding(3) var<storage,read_write> fixtureOutput:array<vec4f>;
@group(0) @binding(5) var<storage,read> secondaryHits:array<Hit>;
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{return (vec2f(pixel)+.5)/vec2f(dims);}
fn proCameraRay(uv:vec2f,jitter:vec2f,time:f32)->vec3f{return normalize(vec3f(uv-.5,1));}
fn uCamPos()->vec3f{return vec3f(3,4,5);}
fn loadPrimaryHit(pixel:vec2i)->Hit{return fixtureHits[u32(pixel.y)*textureDimensions(gbufHit0).x+u32(pixel.x)];}
fn fixtureLit(pixel:vec2i)->vec3f{return vec3f(.1+.03*f32(pixel.x),.4,.7);}
fn fixtureScratch(pixel:vec2i)->vec4f{return vec4f(.8,.3,.2,7);}
fn packAtmosphereDistance(x:f32)->f32{return x*.5+1;}
fn unpackAtmosphereDistance(x:f32)->f32{return (x-1)*2;}
fn attenuatePrimaryWater(ro:vec3f,hit:Hit,color:vec3f)->vec3f{
  return color*vec3f(.9,.8,.7)+vec3f(max(hit.t,0.0)*.00001)+abs(ro)*.000001;
}
fn traceScene(ro:vec3f,rd:vec3f)->Hit{
  let index=u32(abs(ro.x)*7+abs(rd.y)*19)%arrayLength(&secondaryHits);return secondaryHits[index];
}
`;
  const names = ['reflectionMixFactor', 'specularStagePrepare', 'specularStageExpand', 'specularLightLeaf',
    'specularSolarLight', 'specularSolarVisibilityLight', 'specularSkyLight', 'shadeSolarVisibility',
    'shadeInternal', 'shadeLocalInternal', 'shadeSolarInternal', 'specularStageMix', 'specularStageReflectionColor',
    'specularCompactMix', 'specularCompactReflectionColor'];
  const candidate = solarVisibility ? splitSpecularSolarVisibility(compact, selector.functionRange) : null;
  const graphs = solarVisibility ? [compact, skySplit ? splitSpecularSkyStage(candidate, selector.functionRange) : candidate] : [full, compact];
  const shaders = graphs.map(graph => Object.entries(graph.files).map(([_file, code]) => {
    const helpers = names.filter(name => code.includes(`fn ${name}(`)).map(name => {
      let fn = builder.functionRange(code, name).text;
      if (name === 'specularStageExpand') {
        // Reference scene has no water. Keep its canonical opaque branch, avoiding
        // a second water geometry implementation in this deterministic fixture.
        const begin = fn.indexOf('  if (h2.isWater > 0.5) {');
        const opaque = fn.indexOf('    var leaf: SpecularContinuationLeaf;', begin);
        const end = fn.indexOf('  pixel.parent = parent;', opaque);
        if (begin < 0 || opaque < 0 || end < 0) throw Error('Opaque expansion fixture boundary');
        const branch = fn.slice(opaque, end).replace(/\n  }\n$/, '\n');
        fn = fn.slice(0, begin) + branch + fn.slice(end);
      }
      return fn;
    }).join('\n');
    let prefix = prelude.replace(/struct SpecularContinuationLeaf\s*\{[^}]*\}/,
      code.match(/struct SpecularContinuationLeaf\s*\{[^}]*\}/)[0]);
    if (graph.manifest.recordType === 'SpecularCompactPixel') {
      const declaration = code.match(/struct SpecularCompactPixel\s*\{[^}]*\}/)?.[0];
      if (!declaration) throw Error('Compact fixture declaration missing');
      prefix = prefix.replace('@group(0) @binding(0)', `${declaration}\n@group(0) @binding(0)`)
        .replace('array<SpecularContinuationPixel>', 'array<SpecularCompactPixel>');
    }
    const tile = tileWGSL.replace('@group(2) @binding(1)', '@group(0) @binding(4)');
    const main = builder.functionRange(code, 'specularMain').text
      .replaceAll('textureLoad(litColor, pixel).rgb', 'fixtureLit(pixel)')
      .replaceAll('textureLoad(fxScratch, pixel)', 'fixtureScratch(pixel)')
      .replace('textureStore(fxTemp, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
        'fixtureOutput[u32(pixel.y)*dims.x+u32(pixel.x)] = vec4f(color,packAtmosphereDistance(atmosphereDist));');
    return selector.selectStageModuleSource(prefix + external + tile + helpers
      + '\n@compute @workgroup_size(8,8)\n' + main, 'specularMain');
  }));
  const hit = raw.manifest.layouts.Hit, width = 7, height = 3;
  const createHits = (frame, reflected) => {
    const values = new Float32Array(width * height * hit.stride / 4);
    const offset = name => hit.members.find(member => member.name === name).offset / 4;
    for (let i = 0; i < width * height; i++) {
      const start = i * hit.stride / 4, id = (i + frame * 7) % 21;
      const set = (name, value) => { values[start + offset(name)] = value; };
      set('t', id % 7 === 0 ? -1 : reflected ? id % 2 ? 2000 : 2 : id % 6 === 0 ? 150 : 2 + id);
      set('reflectivity', id % 4 === 0 ? 0 : .7);
      set('roughness', id % 2 === 0 ? .01 : .4);
      set('emission', id % 5 === 0 ? 2 : 0);
      set('isRing', reflected ? 0 : id % 8 === 0 ? 1 : 0);
      set('isGravityBody', id % 3 === 0 ? 1 : 0);
      set('isCharacter', id % 4 === 1 ? 1 : 0);
      values.set([.2 + id * .03, .4, .6], start + offset('color'));
      values.set([0, id % 2 ? -1 : 1, 0], start + offset('normal'));
    }
    return [...new Uint32Array(values.buffer)];
  };
  return { shaders, strides: graphs.map(graph => graph.manifest.bytesPerPixel), width, height,
    ...(solarVisibility ? { sequences: graphs.map(graph => Object.keys(graph.files).map((_, i) => i)),
      lightingStages: [[2, 3], skySplit ? [2, 3, 4, 5] : [2, 3, 4]] } : {}),
    frames: [0, 1].map(frame => ({ primary: createHits(frame, false), secondary: createHits(frame, true) })),
    scope: solarVisibility
      ? `Actual compact Specular five versus ${skySplit ? 'seven' : 'six'} stage entries/shade math; deterministic geometry and shadow inputs, partial tiles and reused poison scratch, not real terrain visibility or full scene equivalence.`
      : 'Actual five Specular stage entries and shade/mix bodies; deterministic primary/secondary geometry, no water expansion, partial tiles and reused poison scratch, not full scene equivalence.' };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  writeFileSync(process.argv[2], JSON.stringify(await buildSpecularCompactFixture()), { flag: 'wx' });
}
