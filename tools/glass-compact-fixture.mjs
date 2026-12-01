import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildSplitLightingFixture } from './split-lighting-fixture.mjs';

export async function buildGlassCompactFixture({ width = 7, height = 3, skyStage = false } = {}) {
  if (typeof skyStage !== 'boolean') throw new TypeError('skyStage must be boolean');
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width > 1024 || height > 1024 || width * height > 262144) throw new RangeError('Invalid Glass fixture dimensions');
  const { builder, source, lightingBuilder, ray, manifest, tileWGSL } = await loadRayTransport('glass');
  const raw = builder.generateGlassContinuations(source, { primaryWater: false });
  const full = lightingBuilder.splitLightingStage(ray.createTiledGlassTransport(raw), 'glass');
  const dry = manifest.buildGlassTransportWGSL(ray, { primaryWater: false, pruneStageFunctions: false, maxSpheres: 32 });
  const reconstructLeaf = !skyStage && process.env.AIR_GLASS_RECONSTRUCT_LEAF_QA === '1';
  const compact = skyStage ? lightingBuilder.splitGlassSkyStage(dry)
    : reconstructLeaf ? builder.compactOpaqueGlassTransport(full, { reconstructLeaf: true }) : dry;
  const base = await buildSplitLightingFixture('glass');
  let prelude = base.shaders[0].slice(0, base.shaders[0].indexOf('fn shadeInternal('));
  prelude = prelude.replace('struct FixtureUniforms {', 'struct FixtureUniforms { flags0:vec4f, params0:vec4f,')
    .replace('const u=FixtureUniforms(', 'const u=FixtureUniforms(vec4f(0,0,0,1),vec4f(140,0,0,0),');
  const labStub = 'fn uUseLabMaterials()->f32{return 1.0;}';
  if (!prelude.includes(labStub)) throw Error('Glass fixture material context changed');
  prelude = prelude.replace(labStub,
    'fn uUseLabMaterials()->f32{return select(0.0,1.0,fixtureHits[0].roughness>0.1);}');
  const external = `
@group(0) @binding(2) var<storage,read> fixtureHits:array<Hit>;
@group(0) @binding(3) var<storage,read_write> fixtureOutput:array<vec4f>;
@group(0) @binding(5) var<storage,read> secondaryHits:array<Hit>;
fn proScreenUv(pixel:vec2i,dims:vec2u)->vec2f{return (vec2f(pixel)+.5)/vec2f(dims);}
fn proCameraRay(uv:vec2f,jitter:vec2f,time:f32)->vec3f{return normalize(vec3f(uv-.5,1));}
fn uCamPos()->vec3f{return vec3f(3,4,5);}
fn uBodyCenter()->vec3f{return vec3f(0,0,0);}
fn loadPrimaryHit(pixel:vec2i)->Hit{return fixtureHits[u32(pixel.y)*textureDimensions(gbufHit0).x+u32(pixel.x)];}
fn fixtureLit(pixel:vec2i)->vec3f{return vec3f(.1+.03*f32(pixel.x),.4,.7);}
fn packAtmosphereDistance(x:f32)->f32{return x*.5+1;}
fn unpackAtmosphereDistance(x:f32)->f32{return (x-1)*2;}
fn attenuatePrimaryWater(ro:vec3f,hit:Hit,color:vec3f)->vec3f{
  return color*vec3f(.9,.8,.7)+vec3f(max(hit.t,0.0)*.00001)+abs(ro)*.000001;
}
fn addPathAtmosphere(col:vec3f,rd:vec3f,d:f32)->vec3f{
  if(d<50.0){return col;} return col*.75+abs(rd)*.02+vec3f(d*.0001);
}
fn resolveSceneHit(ro:vec3f,rd:vec3f,allow:f32)->Hit{
  let index=u32(abs(ro.x)*7+abs(rd.y)*19+allow)%arrayLength(&secondaryHits);return secondaryHits[index];
}
fn glassFresnel(cosI:f32,eta:f32)->f32{return clamp(.04+(1.0-.04)*pow(1.0-cosI,5.0),0.0,1.0);}
fn insideOrbitalTube(p:vec3f)->bool{return length(p.xy)<2.0;}
fn glassSpecularGlint(rd:vec3f,n:vec3f,rough:f32)->vec3f{return abs(rd)*.01+abs(n)*.02+vec3f(rough*.001);}
fn orbitalTubeHoopGlow(p:vec3f,ro:vec3f,n:vec3f)->vec3f{return abs(p)*.001+abs(ro)*.001+abs(n)*.01;}
fn intersectGravityBody(ro:vec3f,rd:vec3f)->Hit{
  var hit:Hit;hit.t=-1.0;hit.isGravityBody=1.0;hit.color=abs(rd)*.2;hit.normal=vec3f(0,1,0);return hit;
}
fn glassStagePrepare(ro:vec3f,rd:vec3f,hit:Hit)->GlassStagePixel{
  var record:GlassStagePixel;
  record.isGlass=1.0;
  record.legCount=f32(1u+u32(abs(hit.t))%3u);
  record.behindDist=hit.t+3.0;
  record.applyGlow=select(0.0,1.0,uUseLabMaterials()<0.5);
  record.glint=glassSpecularGlint(rd,hit.normal,hit.roughness);
  record.glow=select(vec3f(0.0),orbitalTubeHoopGlow(ro+rd*hit.t,ro,hit.normal),record.applyGlow>0.5);
  for(var i=0u;i<3u;i++){
    var leg:GlassStageLeg;
    leg.ro=ro+vec3f(f32(i)*.1,0,0);leg.rd=normalize(rd+vec3f(0,f32(i)*.05,0));
    leg.hit=hit;if(i>0u){leg.hit=resolveSceneHit(leg.ro,leg.rd,1.0);}
    leg.pathDist=select(hit.t,max(leg.hit.t,0.0),i>0u);
    leg.fullShade=1.0;leg.useShaded=1.0;
    leg.reflectPolicy=f32(i%2u);leg.applyAtm=f32((i+1u)%2u);
    leg.weight=.25+f32(i)*.1;leg.scale=.9;
    if(i<u32(record.legCount)){record.legs[i]=leg;}
  }
  return record;
}
`;
  const names = ['glassStagePrepare', 'continuationExpand', 'continuationLight', 'continuationSkyLight', 'continuationSolarLight',
    'glassOpaqueShade', 'glassSolarShade', 'shadeInternal', 'shadeLocalInternal', 'shadeSolarInternal',
    'continuationComposeStored', 'continuationComposeStoredLeg'];
  const shaders = [full, compact].map((graph, variant) => Object.entries(graph.files).map(([_file, code]) => {
    const helpers = names.filter(name => code.includes(`fn ${name}(`)).map(name => {
      let text = builder.functionRange(code, name).text;
      if (name === 'continuationExpand') {
        const begin = text.indexOf('  if (!(resolved.t < 0.0) && leg.reflectPolicy > 0.5 && resolved.isWater > 0.5) {');
        const opaque = text.indexOf('    var leaf: GlassContinuationLeaf;', begin);
        const end = text.indexOf('  return parent;', opaque);
        if (begin < 0 || opaque < 0 || end < 0) throw Error('Opaque glass expansion fixture boundary');
        const branch = text.slice(opaque, end).replace(/\n  }\n$/, '\n');
        text = text.slice(0, begin) + '  {\n' + branch + '  }\n' + text.slice(end);
      }
      if (name === 'glassStagePrepare') return '';
      return text;
    }).filter(Boolean).join('\n');
    let prefix = prelude;
    if (variant) {
      const parent = code.match(/struct GlassCompactParent\s*\{[^}]*\}/)?.[0];
      const declaration = code.match(/struct GlassCompactPixel\s*\{[^}]*\}/)?.[0];
      if (!parent || !declaration) throw Error('Compact fixture declaration missing');
      prefix = prefix.replace('@group(0) @binding(0)', `${parent}\n${declaration}\n@group(0) @binding(0)`)
        .replace('array<GlassContinuationPixel>', 'array<GlassCompactPixel>');
    }
    const tile = tileWGSL.replace('@group(2) @binding(1)', '@group(0) @binding(4)');
    const main = builder.functionRange(code, 'glassMain').text
      .replaceAll('textureLoad(litColor, pixel).rgb', 'fixtureLit(pixel)')
      .replace('textureStore(fxScratch, pixel, vec4f(color, packAtmosphereDistance(atmosphereDist)));',
        'fixtureOutput[u32(pixel.y)*dims.x+u32(pixel.x)] = vec4f(color,packAtmosphereDistance(atmosphereDist));');
    return builder.selectStageModuleSource(prefix + external + tile + helpers
      + '\n@compute @workgroup_size(8,8)\n' + main, 'glassMain');
  }));
  const hit = raw.manifest.layouts.Hit;
  const createHits = (frame, secondary) => {
    const values = new Float32Array(width * height * hit.stride / 4);
    const offset = name => hit.members.find(member => member.name === name).offset / 4;
    for (let i = 0; i < width * height; i++) {
      const start = i * hit.stride / 4, id = (i + frame * 7) % 21;
      const set = (name, value) => { values[start + offset(name)] = value; };
      set('t', id % 7 === 0 ? -1 : secondary ? (id % 2 ? 2000 : 2 + id) : 2 + id);
      set('roughness', id % 2 === 0 ? .01 : .4);
      set('emission', id % 5 === 0 ? 2 : 0);
      set('isRing', secondary ? 0 : id % 3 === 0 ? 0 : 1);
      set('isGravityBody', id % 3 === 0 ? 1 : 0);
      set('isCharacter', id % 4 === 1 ? 1 : 0);
      set('isWater', 0);
      values.set([.2 + id * .03, .4, .6], start + offset('color'));
      values.set([0, id % 2 ? -1 : 1, 0], start + offset('normal'));
    }
    return [...new Uint32Array(values.buffer)];
  };
  return {
    shaders, strides: [3024, compact.manifest.bytesPerPixel], width, height,
    dispatchZ: [
      Object.keys(full.files).map(name => name.endsWith('-lighting.wgsl') ? 12 : 1),
      Array.from(manifest.getGlassTransportStages({primaryWater:false,glassSkyStage:skyStage}), stage => stage.workgroupsZ ?? 1),
    ],
    frames: [0, 1].map(frame => ({ primary: createHits(frame, false), secondary: createHits(frame, true) })),
    omissions: skyStage ? [0,1,2,3,4,5].map(omit => [0,1,2,3,4,5].filter(stage => stage !== omit))
      : [[0, 1, 2, 3], [0, 1, 3, 4], [0, 2, 3, 4]],
    scope: skyStage
      ? 'Canonical five-stage/full vs candidate six-stage/compact dry Glass; deterministic geometry/atmosphere stubs, poisoned reused scratch and six omission controls; no wet-scene or runtime-performance acceptance.'
      : 'Actual five Glass stage entries and dry/full helpers; deterministic primary/secondary geometry, atmosphere stubs, poison-reused scratch and three omission controls; not full scene equivalence.',
  };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const reconstructed = process.env.AIR_GLASS_RECONSTRUCT_LEAF_QA === '1';
  const options = reconstructed ? { width: 259, height: 9 } : {};
  writeFileSync(process.argv[2], JSON.stringify(await buildGlassCompactFixture(options)), { flag: 'wx' });
}
