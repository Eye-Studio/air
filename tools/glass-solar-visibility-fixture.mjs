import { writeFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const hash = text => createHash('sha256').update(text).digest('hex');
const plain = value => JSON.parse(JSON.stringify(value));
const caseNames = ['MISS', 'unshaded', 'emission', 'zero-visibility', 'quarter-visibility',
  'half-visibility', 'full-visibility', 'deep-night', 'city', 'cloud', 'water-sky',
  'water-invalid', 'zero-distance', 'reflection-shadow-policy', 'water-opaque-Beer', 'below-diffuse-threshold'];
const bindings = [
  { group: 0, binding: 0, kind: 'uniform', bytes: 64 },
  { group: 1, binding: 0, kind: 'texture_2d<f32>' },
  { group: 2, binding: 0, kind: 'storage-read_write' },
  { group: 2, binding: 1, kind: 'uniform', bytes: 16 },
];

function extract(source, expression, label) {
  const matches = [...source.matchAll(expression)];
  if (matches.length !== 1) throw Error(`Fixture source boundary changed: ${label}`);
  return matches[0][0];
}

export async function buildGlassSolarVisibilityFixture() {
  const t = await loadRayTransport('glass');
  const fn = (source, name) => t.builder.functionRange(source, name).text;
  const variants = [];
  for (const primaryWater of [true, false]) {
    const options = { maxSpheres: 32, primaryWater, pruneStageFunctions: false,
      glassSolarVisibilityStage: false, glassSkyStage: false };
    const baseline = t.manifest.buildGlassTransportWGSL(t.ray, options);
    const candidate = t.manifest.buildGlassTransportWGSL(t.ray, { ...options, glassSolarVisibilityStage: true });
    const layouts = baseline.manifest.layouts;
    const recordType = primaryWater ? 'GlassContinuationPixel' : 'GlassCompactPixel';
    const parentType = primaryWater ? 'GlassContinuationParent' : 'GlassCompactParent';
    const leafType = 'GlassContinuationLeaf';
    const offset = (type, name) => {
      const field = layouts[type]?.members.find(m => m.name === name);
      if (!field) throw Error(`Missing fixture ABI ${type}.${name}`);
      return field.offset;
    };
    const stride = baseline.manifest.bytesPerPixel;
    if (stride !== (primaryWater ? 3024 : 1104) || layouts[leafType].stride !== 176
      || offset(leafType, 'solarVisibility') !== 148 || offset(leafType, 'color') !== 160) {
      throw Error('Fixture Glass ABI changed');
    }
    const source = baseline.files['glass-solar-lighting.wgsl'];
    const types = ['Hit', 'GlassStageLeg', 'GlassStagePixel', leafType,
      ...(primaryWater ? [] : ['GlassCompactParent', 'GlassCompactPixel']),
      ...(primaryWater ? ['GlassContinuationParent', 'GlassContinuationPixel'] : [])];
    const declarations = types.map(name => extract(source,
      new RegExp(`struct ${name}\\s*\\{[^}]*\\}`, 'g'), name)).join('\n');
    const constants = [...source.matchAll(/const WATER_SEC_\w+[^;]*;/g)].map(m => m[0]).join('\n');
    const status = name => Number(extract(source, new RegExp(`const ${name}[^;]*;`, 'g'), name)
      .match(/=\s*(\d+)/)?.[1]);
    const opaque = status('WATER_SEC_OPAQUE'), sky = status('WATER_SEC_SKY');
    if (!Number.isInteger(opaque) || !Number.isInteger(sky) || opaque === sky) throw Error('Water status ABI');
    const invalid = [0, 1, 2, 3, 4].find(n => n !== opaque && n !== sky);
    // Only the solar boundary is under test. External visibility/sky are finite stubs.
    const prelude = `${declarations}\n${constants}\n${t.ray.createSolarUnitsWGSL()}
struct FixtureUniforms { flags1:vec4f, sunDirIntensity:vec4f, atmosphereParams:vec4f, fixtureSettings:vec4f }
@group(0) @binding(0) var<uniform> u:FixtureUniforms;
@group(1) @binding(0) var gbufHit0:texture_2d<f32>;
@group(2) @binding(0) var<storage,read_write> glassStageRecords:array<${recordType}>;
${t.tileWGSL}
fn proPixelCoord(gid:vec3u)->vec2i{return vec2i(gid.xy);}
fn getSkyColor(rd:vec3f)->vec3f{return vec3f(.15,.3,.5)+abs(rd)*.125;}
const waterSurface=array<f32,27>(${Array.from({ length: 27 }, (_, i) =>
      i === 24 ? '.11' : i === 25 ? '.23' : i === 26 ? '.37' : '0.0').join(',')});
${fn(source, 'waterAttenuation')}
${fn(source, 'softSunDiffuse')}
fn directionalShadow(pos:vec3f,n:vec3f,s:vec3f,g:f32)->f32{
  let i=u32(abs(pos.x))%4u;return select(f32(i)*.25,1.0,i==3u);
}
fn cloudOpticalDepth(pos:vec3f,s:vec3f,t:f32)->f32{return 2500.0+abs(pos.x)*37.0;}
fn sunAtmosphereColor(pos:vec3f)->vec3f{return vec3f(.6,.8,.95)+abs(pos.x)*.001;}
fn uCameraHeight()->f32{return u.fixtureSettings.x;}
fn sampleNightTexture(n:vec3f)->vec3f{return vec3f(.1,.25,.4)+abs(n)*.01;}
`;
    const moduleSources = [source, candidate.files['glass-solar-visibility.wgsl'],
      candidate.files['glass-solar-lighting.wgsl']];
    const helpers = [
      ['shadeSolarInternal', 'glassSolarShade', 'continuationSolarLight'],
      ['shadeGlassSolarVisibility', 'glassSolarVisibilityShade', 'continuationSolarVisibilityLight'],
      ['shadeSolarInternal', 'glassSolarShade', 'continuationSolarLight'],
    ];
    const modules = moduleSources.map((code, index) => {
      const canonical = [...helpers[index], 'glassMain'].map(name => ({ name, text: fn(code, name) }));
      const shader = t.builder.selectStageModuleSource(prelude
        + canonical.slice(0, -1).map(f => f.text).join('\n')
        + '\n@compute @workgroup_size(8,8,1)\n' + canonical.at(-1).text, 'glassMain');
      for (const name of ['waterAttenuation', 'softSunDiffuse']) {
        if (shader.includes(`fn ${name}(`)) canonical.push({ name, text: fn(code, name) });
      }
      return { id: ['baseline-solar', 'visibility', 'consumer-solar'][index], code: shader,
        sha256: hash(shader), canonical, bindings: plain(bindings) };
    });
    const width = 17, height = 2, count = width * height;
    const words = new Uint32Array(count * stride / 4).fill(0x4b123456);
    const floats = new Float32Array(words.buffer), colorWords = [], visibilityWords = [], cases = [];
    const set = (at, value) => { floats[at / 4] = value; };
    const vec = (at, values) => { floats.set(values, at / 4); };
    let serial = 0;
    for (let pixel = 0; pixel < count; pixel++) {
      const origin = pixel * stride, active = pixel % 7 !== 0, legs = pixel % 4;
      set(origin + offset(recordType, 'base') + offset('GlassStagePixel', 'isGlass'), active ? 1 : 0);
      set(origin + offset(recordType, 'base') + offset('GlassStagePixel', 'legCount'), legs);
      if (!active) continue;
      for (let leg = 0; leg < legs; leg++) {
        const parent = origin + offset(recordType, 'parents') + leg * layouts[parentType].stride;
        const water = primaryWater && (pixel + leg) % 5 !== 0;
        const rays = 1 + (pixel + leg) % 2;
        if (primaryWater) {
          set(parent + offset(parentType, 'waterMode'), water ? 1 : 0);
          set(parent + offset(parentType, 'rayCount'), rays);
        }
        for (let lane = 0; lane < (water ? rays * 2 : 1); lane++) {
          const at = parent + offset(parentType, primaryWater ? 'leaves' : 'leaf') + lane * layouts[leafType].stride;
          const id = serial++ % caseNames.length, hit = at + offset(leafType, 'hit');
          floats.fill(0, hit / 4, (hit + layouts.Hit.stride) / 4);
          const distance = id === 0 ? -1 : id === 12 ? 0 : id === 9 ? 2000 : 2;
          const visIndex = id === 3 ? 0 : id === 4 ? 1 : id === 5 ? 2 : 3;
          vec(at + offset(leafType, 'ro'), [visIndex, 0, 0]);
          vec(at + offset(leafType, 'rd'), [0, 0, 1]);
          set(hit + offset('Hit', 't'), distance);
          vec(hit + offset('Hit', 'normal'), [0, id === 7 ? -1 : id === 8 ? -.02 : id === 15 ? .00005 : 1, 0]);
          vec(hit + offset('Hit', 'color'), [.3 + serial * .03, .7, 1.2]);
          set(hit + offset('Hit', 'emission'), id === 2 ? 3 : 0);
          set(hit + offset('Hit', 'isGravityBody'), [7, 8, 9].includes(id) ? 1 : 0);
          set(at + offset(leafType, 'fullShade'), id === 1 || id === 13 ? 0 : 1);
          set(at + offset(leafType, 'useShaded'), id === 1 ? 0 : 1);
          set(at + offset(leafType, 'status'), id === 10 ? sky : id === 11 ? invalid : opaque);
          set(at + offset(leafType, 'waterPath'), .25 + (serial % 5) * .7);
          set(at + offset(leafType, 'inWater'), water ? 1 : 0);
          set(at + offset(leafType, 'weight'), .25);
          set(at + offset(leafType, 'solarVisibility'), -.375);
          vec(at + offset(leafType, 'color'), [1.1 + serial * .05, .8, 2.3]);
          const color = (at + offset(leafType, 'color')) / 4;
          colorWords.push(color, color + 1, color + 2);
          visibilityWords.push((at + offset(leafType, 'solarVisibility')) / 4);
          cases.push({ name: caseNames[id], pixel, leg, lane, water, colorWord: color });
        }
      }
    }
    variants.push({ id: primaryWater ? 'full' : 'dry', stride, layouts: plain(layouts), recordType,
      modules, width, height, textureSize: [width + 4, height + 2], tile: [2, 1, width, height],
      dispatch: [Math.ceil(width / 8), Math.ceil(height / 8), primaryWater ? 12 : 3],
      initial: [...words], colorWords, visibilityWords, cases,
      scenarios: [
        { id: 'solar-cloud-night', uniform: [0, 0, .65, 0, 0, 1, 0, 3, 1, 0, 1, 0, 200000, 0, 0, 0] },
        { id: 'reflection-main-shadows-disabled', uniform: [0, 0, .25, 0, 0, 1, 0, 3, 1, 0, 1, 0, 200000, 0, 0, 0] },
        { id: 'sun-disabled', uniform: [0, 0, .65, 0, 0, 1, 0, 3, 0, 0, 1, 0, 200000, 0, 0, 0] },
        { id: 'sun-intensity-threshold', uniform: [0, 0, .65, 0, 0, 1, 0, .001, 1, 0, 1, 0, 200000, 0, 0, 0] },
        { id: 'atmosphere-disabled', uniform: [0, 0, .65, 0, 0, 1, 0, 3, 1, 0, 0, 0, 200000, 0, 0, 0] },
      ],
      runs: { baseline: [0], split: [1, 2], producerOnly: [1], omittedProducer: [2],
        poisonedProducer: [1, 'poison', 2], reseeded: [1, 2] },
    });
  }
  const fixture = { version: 1, scope: 'Actual production tiled glassMain solar entries, real full/dry scratch ABI; populated prior local color. External sky, geometry visibility, atmosphere and clouds are deterministic finite stubs. Canonical Beer helper uses fixed absorption coefficients. NOT production scene, physical transport, compile-time or performance validation.',
    stubs: ['getSkyColor', 'directionalShadow', 'cloudOpticalDepth', 'sunAtmosphereColor',
      'uCameraHeight', 'sampleNightTexture', 'proPixelCoord'], variants };
  validateGlassSolarVisibilityFixture(fixture);
  return fixture;
}

export function validateGlassSolarVisibilityFixture(fixture) {
  if (fixture?.version !== 1 || fixture.variants?.length !== 2) throw Error('Fixture schema');
  for (const v of fixture.variants) {
    if (v.stride !== (v.id === 'full' ? 3024 : 1104) || v.initial.length * 4 !== v.width * v.height * v.stride
      || v.dispatch[2] !== (v.id === 'full' ? 12 : 3)) throw Error('Fixture ABI/dispatch');
    if (v.layouts.GlassContinuationLeaf.stride !== 176
      || v.layouts.GlassContinuationLeaf.members.find(m => m.name === 'solarVisibility')?.offset !== 148) throw Error('Fixture leaf ABI');
    if (new Set(v.cases.map(c => c.name)).size !== caseNames.length) throw Error('Fixture case coverage');
    if (v.id === 'full' && ['water-sky', 'water-invalid', 'water-opaque-Beer'].some(name =>
      !v.cases.some(c => c.water && c.name === name))) throw Error('Fixture water coverage');
    if (v.modules.length !== 3) throw Error('Fixture module count');
    for (const [index, module] of v.modules.entries()) {
      if (hash(module.code) !== module.sha256) throw Error('Fixture source integrity');
      if (JSON.stringify(module.bindings) !== JSON.stringify(bindings)) throw Error('Fixture resource metadata');
      const actual = [...module.code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)]
        .map(m => `${m[1]}/${m[2]}`).sort();
      if (actual.join() !== ['0/0', '1/0', '2/0', '2/1'].join()) throw Error('Fixture reachable resources');
      for (const f of module.canonical) if (!module.code.includes(f.text)) throw Error('Fixture canonical function changed');
      if (!module.code.includes('@workgroup_size(8,8,1)')) throw Error('Fixture workgroup');
      if (index === 1 && /\b(?:sunAtmosphereColor|getSkyColor|waterAttenuation|cloudOpticalDepth)\b/.test(module.code)) throw Error('Fixture producer closure');
      if (index === 2 && /\bdirectionalShadow\b/.test(module.code)) throw Error('Fixture consumer closure');
    }
    const colors = new Set(v.colorWords), visibility = new Set(v.visibilityWords);
    if (colors.size !== v.cases.length * 3 || visibility.size !== v.cases.length
      || [...visibility].some(w => colors.has(w)) || [...colors, ...visibility].some(w =>
        !Number.isInteger(w) || w < 0 || w >= v.initial.length)) throw Error('Fixture write ownership');
    if (JSON.stringify(v.runs) !== JSON.stringify({ baseline: [0], split: [1, 2], producerOnly: [1],
      omittedProducer: [2], poisonedProducer: [1, 'poison', 2], reseeded: [1, 2] })) throw Error('Fixture negative controls');
  }
  return true;
}

export function writeGlassSolarVisibilityFixture(output, fixture) {
  validateGlassSolarVisibilityFixture(fixture);
  const target = resolve(output), directory = resolve(root, '.air-agents');
  const lexical = relative(directory, resolve(target, '..'));
  if (lexical.startsWith('..') || isAbsolute(lexical) || !target.endsWith('.json')) throw Error('Fresh .air-agents JSON path required');
  const parent = realpathSync(resolve(target, '..'));
  const allowed = realpathSync(directory);
  const rel = relative(allowed, parent);
  if (rel.startsWith('..') || isAbsolute(rel) || !target.endsWith('.json')) throw Error('Fresh .air-agents JSON path required');
  writeFileSync(target, JSON.stringify(fixture), { flag: 'wx' });
  return target;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Usage: glass-solar-visibility-fixture.mjs <fresh .air-agents/output.json>');
  console.log(writeGlassSolarVisibilityFixture(process.argv[2], await buildGlassSolarVisibilityFixture()));
}
