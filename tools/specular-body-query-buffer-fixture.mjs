import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

// This fixture deliberately does not exercise terrain traversal or real materials.
export async function buildSpecularBodyQueryBufferFixture() {
  const { manifest, ray, builder, tileWGSL } = await loadRayTransport('specular');
  const options = { maxSpheres: 32, primaryWater: false, worldGeometry: true,
    globalRelief: true, cloudTransport: false };
  const original = manifest.buildSpecularTransportWGSL(ray, options);
  const candidate = manifest.buildSpecularTransportWGSL(ray, { ...options, specularBodyQuery: true });
  const source = original.files['specular-expand.wgsl'];
  const width = 7, height = 3, stride = 384;
  if (original.manifest.bytesPerPixel !== stride) throw Error('Compact record ABI changed');
  const fn = (code, name) => builder.functionRange(code, name).text;
  const declaration = name => {
    const found = source.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`));
    if (!found) throw Error(`Missing actual declaration ${name}`);
    return found[0];
  };
  const declarations = ['Hit', 'GravityBodyHit', 'Sphere', 'BoxPrim', 'LineLightPrim',
    'SceneTraceResult', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']
    .map(declaration).join('\n');
  const opaqueStatus = source.match(/const WATER_SEC_OPAQUE\s*:\s*u32\s*=\s*1u;/)?.[0];
  if (!opaqueStatus) throw Error('Opaque continuation status changed');
  const common = `${declarations}
struct ProbeCase { roots:vec4f, flags:vec4f, normalLine:vec4f, material:vec4f, }
struct FixtureFrame { renderParams:vec4f, }
const u=FixtureFrame(vec4f(1.0));
${opaqueStatus}
@group(0) @binding(0) var<storage,read_write> specularStageRecords:array<SpecularCompactPixel>;
@group(0) @binding(1) var<storage,read> cases:array<ProbeCase>;
@group(0) @binding(2) var<storage,read_write> results:array<u32>;
var<private> spheres:array<Sphere,1>;
var<private> boxes:array<BoxPrim,1>;
var<private> lineLights:array<LineLightPrim,1>;
var<private> waterSurface:array<f32,8>;
fn fixtureCase(ro:vec3f)->ProbeCase { return cases[u32(ro.x)-1u]; }
fn proPixelCoord(gid:vec3u)->vec2i { return vec2i(gid.xy); }
fn sphereCount()->i32 { return 1; }
fn boxCount()->i32 { return 1; }
fn lineLightCount()->i32 { return 1; }
fn uLineLightDrawGeometry()->f32 { return 1.0; }
fn uCharacterPrimaryVisible()->f32 { return 1.0; }
fn uGravityBodyRadius()->f32 { return 6371000.0; }
fn uBodyCenter()->vec3f { return vec3f(0.0); }
fn uFov()->f32 { return 70.0; }
fn uResolution()->vec2f { return vec2f(${width},${height}); }
fn sampleGroundTexture(n:vec3f,f:f32)->vec3f { return vec3f(.3,.4,.5); }
fn intersectGravityBodyHit(ro:vec3f,rd:vec3f)->GravityBodyHit {
  let c=fixtureCase(ro); return GravityBodyHit(c.roots.x,c.flags.x,c.normalLine.xyz);
}
fn intersectSphere(ro:vec3f,rd:vec3f,c:vec3f,r:f32)->f32 { return fixtureCase(ro).roots.y; }
fn fixtureHit(t:f32,tag:f32)->Hit {
  var h=makeHit();h.t=t;h.normal=vec3f(0,1,0);h.color=vec3f(.2,.4,tag);
  h.reflectivity=.3;h.roughness=.2;return h;
}
fn intersectBox(ro:vec3f,rd:vec3f,b:BoxPrim)->Hit { return fixtureHit(fixtureCase(ro).flags.z,.6); }
fn applyLabBoxMaterial(h:ptr<function,Hit>,p:vec3f,b:BoxPrim) {}
fn intersectLineLight(ro:vec3f,rd:vec3f,b:LineLightPrim)->Hit { return fixtureHit(fixtureCase(ro).normalLine.w,.8); }
fn traceCharacter(ro:vec3f,rd:vec3f)->Hit {
  var h=fixtureHit(fixtureCase(ro).roots.z,.9);h.isCharacter=1.0;return h;
}
fn intersectOrbitalHoops(ro:vec3f,rd:vec3f)->f32 { return fixtureCase(ro).flags.y; }
fn intersectOrbitalTube(ro:vec3f,rd:vec3f)->f32 { return fixtureCase(ro).roots.w; }
fn orbitalHoopNormalAt(p:vec3f,d:vec3f)->vec3f { return vec3f(1,0,0); }
fn orbitalTubeNormalAt(p:vec3f,d:vec3f)->vec3f { return vec3f(0,0,1); }
fn intersectWaterSurface(ro:vec3f,rd:vec3f)->vec4f { return vec4f(-1,0,1,0); }
${fn(source, 'makeHit')}
${tileWGSL.replace('@group(2) @binding(1)', '@group(0) @binding(3)')}
`;
  const make = (code, names) => common + names.map(name => fn(code, name)).join('\n')
    + '\n@compute @workgroup_size(8,8)\n'
    + fn(code, 'specularMain').replaceAll('textureDimensions(gbufHit0)', `vec2u(${width}u,${height}u)`);
  const shaders = {
    baseline: make(source, ['traceOpaqueSceneResult', 'traceSceneResult', 'traceSceneEx', 'traceScene']),
    bodyQuery: make(candidate.files['specular-body-query.wgsl'], []),
    expand: make(candidate.files['specular-expand.wgsl'],
      ['specularTraceOpaqueSceneResultWithBody', 'specularTraceSceneResultWithBody']),
  };
  const layouts = original.manifest.layouts;
  const offset = (type, member) => layouts[type].members.find(m => m.name === member).offset / 4;
  const leafWord = offset('SpecularCompactPixel', 'leaf');
  const hitWord = leafWord + offset('SpecularContinuationLeaf', 'hit');
  const vectorWords = start => [start, start + 1, start + 2];
  const meaningfulLeafWords = [
    ...vectorWords(leafWord + offset('SpecularContinuationLeaf', 'ro')),
    ...vectorWords(leafWord + offset('SpecularContinuationLeaf', 'rd')),
    hitWord + offset('Hit', 't'),
    ...vectorWords(hitWord + offset('Hit', 'normal')),
    ...['isGravityBody', 'isCharacter', 'isRing', 'sphereId'].map(name => hitWord + offset('Hit', name)),
  ];
  const frames = [0, 1].map(frame => {
    const records = new Float32Array(width * height * stride / 4);
    const cases = new Float32Array(width * height * 16);
    const acceptedRows = [];
    for (let i = 0; i < width * height; i++) {
      const start = i * stride / 4, id = (i + frame * 5) % 12;
      for (let j = 0; j < stride / 4; j++) records[start + j] = -900 - frame * 100 - i - j / 128;
      const put = (member, values) => records.set(values, start + offset('SpecularCompactPixel', member));
      const active = id !== 1, reflection = id !== 2;
      put('isSpecular', [Number(active), .25, 31 + i, 0]);
      const base = start + offset('SpecularCompactPixel', 'base');
      records.fill(0, base, base + layouts.SpecularStageBase.stride / 4);
      const setBase = (name, values) => records.set(values, base + offset('SpecularStageBase', name));
      setBase('applyReflection', [Number(reflection), .7, .4, id % 2]);
      setBase('reflOrigin', [i + 1, 10 + frame, 3]);
      setBase('reflDir', [0, -1, 0]);
      // body, sphere, character, tube; terrain, hoop, box, reserved;
      // terrain normal xyz, line; reserved material vector.
      const roots = [2 + frame, -1, -1, -1];
      if (id === 0) roots[0] = -1;
      if (id === 3) roots[1] = 1;
      if (id === 4) roots[2] = .5;
      if (id === 5) roots[3] = .75;
      if (id === 6) roots[1] = 20;
      const flags = [id % 2, id === 7 ? .6 : -1, id === 8 ? .4 : -1, 0];
      cases.set([...roots, ...flags, id % 2 ? .6 : 0, id % 2 ? .8 : 1, 0,
        id === 9 ? .3 : -1, 0, 0, 0, 0], i * 16);
      if (active && reflection) acceptedRows.push(i);
    }
    return { records: [...new Uint32Array(records.buffer)], cases: [...new Uint32Array(cases.buffer)], acceptedRows };
  });
  return { width, height, stride, leafOffsetBytes: leafWord * 4, meaningfulLeafWords,
    tileWidth: 4, tileHeight: 2, caseStride: 64,
    caseLayout: { roots: ['body', 'sphere', 'character', 'tube'],
      flags: ['isTerrain', 'hoop', 'box', 'reserved'], normalLine: ['nx', 'ny', 'nz', 'line'],
      material: ['reserved', 'reserved', 'reserved', 'reserved'] }, shaders, frames,
    scope: 'Actual dryworldglobalrelief original Expand, body producer and seeded Expand entries, pinned scene selection and actual declarations; controlled external roots/material helpers, no textures. Full 384-byte records, inactive poison preservation, two frames, partial tiles and reused scratch. NOT full-world geometry, GPU execution, image, performance or acceptance evidence.' };
}
