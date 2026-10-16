import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const f = Math.fround;
const hash = text => createHash('sha256').update(text).digest('hex');
const structNames = ['Hit', 'DirectContinuationLeaf', 'DirectContinuationParent', 'DirectStageBase', 'DirectContinuationPixel'];
const declaration = (source, name) => {
  const matches = [...source.matchAll(new RegExp(`\\bstruct ${name}\\s*\\{[\\s\\S]*?\\}`, 'g'))];
  if (matches.length !== 1) throw new Error(`Expected one actual ${name} declaration`);
  return matches[0][0];
};

// Recompute nested WGSL storage layouts from the extracted declarations, not a legacy Hit ABI.
export function validateComposeLayouts(structs, manifest) {
  const types = { f32: [4, 4], u32: [4, 4], vec2f: [8, 8], vec3f: [12, 16], vec4f: [16, 16] };
  const round = (n, a) => Math.ceil(n / a) * a;
  for (const name of structNames) {
    const body = structs[name].replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, '').split('{')[1].split('}')[0];
    const fields = [...body.matchAll(/(\w+)\s*:\s*(array<\w+,\s*\d+>|\w+)\s*,/g)];
    if (body.replace(/\w+\s*:\s*(?:array<\w+,\s*\d+>|\w+)\s*,/g, '').trim()) throw new Error(`Unsupported ${name} layout`);
    let size = 0;
    let alignment = 1;
    const members = fields.map(([, field, type]) => {
      const array = /^array<(\w+),\s*(\d+)>$/.exec(type);
      const element = array ? types[array[1]] : types[type];
      if (!element) throw new Error(`Unsupported layout type ${type}`);
      const [bytes, align] = element;
      const fieldSize = array ? round(bytes, align) * Number(array[2]) : bytes;
      size = round(size, align);
      const member = { name: field, type, offset: size, size: fieldSize, alignment: align };
      size += fieldSize;
      alignment = Math.max(alignment, align);
      return member;
    });
    const stride = round(size, alignment);
    types[name] = [stride, alignment];
    const actual = manifest.layouts[name];
    if (!actual || actual.stride !== stride || actual.alignment !== alignment
      || JSON.stringify(actual.members) !== JSON.stringify(members)) throw new Error(`${name} actual layout differs from manifest`);
  }
  if (types.DirectContinuationPixel[0] !== 816 || manifest.bytesPerPixel !== 816) throw new Error('Compose protocol requires actual stride 816');
}

// Slots 0..5: modes, parent (w = optional diagnostic flag), camera, primary hit, prepared color, absorption.
// Slots 6..13: four distinct color/weight and origin/path pairs. Slots 14..21 are finite padding.
export function composeCases({ diagnosticPort = false } = {}) {
  const cases = [];
  for (const water of [0, .5, 1]) for (const ordinary of [0, .5, 1])
    for (const rays of [1, 2]) for (const exit of [0, .5, 1])
      for (const fresnel of [0, .31, 1]) for (const distance of [0, 2.75]) {
        const i = cases.length;
        const slots = Array.from({ length: 22 }, () => [0, 0, 0, 0]);
        slots[0] = [i % 3 / 2, (i + 1) % 3 / 2, water, ordinary];
        slots[1] = [exit, fresnel, rays, 0];
        slots[2] = [i % 2, .25 + i % 7 * .125, -1.25, 0];
        slots[3] = [distance, i % 3 / 2, .17, .23];
        slots[4] = [.2 + i * .003, .7 + i % 5 * .04, .4 + i % 11 * .02, 0];
        slots[5] = [.17, .31, .53, 0];
        for (let leaf = 0; leaf < 4; leaf++) {
          slots[6 + 2 * leaf] = [.13 + i * .002 + leaf * .19, .21 + leaf * .11,
            .91 - leaf * .13 + i % 9 * .01, .2 + leaf * .17];
          slots[7 + 2 * leaf] = [leaf + .125, -leaf - .25, .5 + leaf, .75 + leaf];
        }
        cases.push({ name: `w${water}-o${ordinary}-r${rays}-e${exit}-f${fresnel}-d${distance}-${i}`,
          slots: slots.map(row => row.map(f)) });
      }
  if (diagnosticPort) {
    for (const [j, index] of [216, 250, 289, 323].entries()) {
      const slots = cases[index].slots.map(row => [...row]);
      slots[1][3] = j === 0 ? .5 : 1;
      slots[4][0] = f(2 + j * .75);
      slots[10][1] = f(3 + j * .5);
      slots[12][2] = f(4 + j * .25);
      cases.push({ name: `controlled-diagnostic-${j}-flag${slots[1][3]}`, slots });
    }
  }
  return cases;
}

export function referenceCompose(slots, { omitExitAttenuation = false, diagnosticPort = false } = {}) {
  if (diagnosticPort && slots[0][2] > .5 && slots[1][3] > .5) {
    return [f(slots[4][0] + f(slots[3][0] * .125)),
      f(slots[10][1] + f(slots[1][1] * .25)),
      f(slots[12][2] + f(slots[2][1] * .5)), 1];
  }
  const attenuation = distance => slots[5].slice(0, 3).map(a => f(1 / f(1 + f(a * f(Math.max(distance, 0))))));
  let color = slots[4].slice(0, 3);
  if (slots[0][2] > .5) {
    color = [0, 0, 0];
    for (let ray = 0; ray < slots[1][2]; ray++) {
      const weight = ray === 1 ? f(1 - slots[1][1]) : slots[1][1];
      for (let terminal = 0; terminal < 2; terminal++) {
        const leaf = slots[6 + 2 * (2 * ray + terminal)];
        const combined = f(weight * leaf[3]);
        color = color.map((c, k) => f(c + f(combined * leaf[k])));
      }
    }
    if (slots[1][0] > .5 && !omitExitAttenuation) {
      const transmission = attenuation(slots[3][0]);
      color = color.map((c, k) => f(c * transmission[k]));
    }
  } else if (slots[0][3] > .5) color = slots[6].slice(0, 3);
  if (slots[2][0] > .5 && slots[3][1] <= .5 && slots[3][0] > 0) {
    const transmission = attenuation(f(slots[3][0] + f(Math.abs(slots[2][1]))));
    color = color.map((c, k) => f(c * transmission[k]));
  }
  return [...color, 1];
}

export async function buildDirectIndexedComposeFixture(sourceRoot, { omitExitAttenuation = false } = {}) {
  const root = resolve(sourceRoot);
  const helperPath = resolve(root, 'tests/helpers/ray-transport.mjs');
  const { loadRayTransport } = await import(pathToFileURL(helperPath).href);
  const { source, builder, result } = await loadRayTransport('direct');
  const structs = Object.fromEntries(structNames.map(name => [name,
    declaration(name === 'Hit' ? source : result.files['direct-prepare.wgsl'], name)]));
  validateComposeLayouts(structs, result.manifest);
  const valueCompose = builder.functionRange(result.helpersWGSL, 'directStageCompose').text;
  const storedCompose = result.storedComposeWGSL;
  if (typeof storedCompose !== 'string' || !storedCompose.includes('directStageRecords[recordIndex]')) throw new Error('Missing actual indexed compose helper');
  const diagnosticPort = /\b(?:waterSurface|directWaterDiagnostics)\b/.test(valueCompose + storedCompose);
  if (diagnosticPort) {
    const branch = argument => new RegExp(`if\\s*\\(waterSurface\\[2\\]\\s*>\\s*0\\.5\\)\\s*\\{\\s*return directWaterDiagnostics\\(${argument}\\);\\s*\\}`);
    if (!branch('pixel').test(valueCompose)
      || !branch('directStageRecords\\[recordIndex\\]').test(storedCompose)
      || /\bpixel\b/.test(storedCompose)) throw new Error('Optional diagnostic compose contract changed (expected indexed record argument, no bare pixel)');
  }
  const exitStatement = 'color *= waterAttenuation(directStageRecords[recordIndex].base.primaryHit.t);';
  if (storedCompose.split(exitStatement).length !== 2) throw new Error('Stored exit attenuation contract changed');
  const selectedCompose = omitExitAttenuation ? storedCompose.replace(exitStatement, '/* Negative control: omit exit attenuation. */') : storedCompose;
  const cases = composeCases({ diagnosticPort });
  const shader = `${Object.values(structs).join('\n')}
struct FixtureCase { slots: array<vec4f, 22>, }
@group(0) @binding(0) var<storage, read> fixtures: array<FixtureCase>;
@group(0) @binding(1) var<storage, read_write> directStageRecords: array<DirectContinuationPixel>;
@group(0) @binding(2) var<storage, read_write> outputs: array<vec4f>;
var<private> absorption: vec3f;
${diagnosticPort ? `// Controlled diagnostic port, NOT the production geometry diagnostic implementation.
var<private> waterSurface: array<f32, 32>;
fn directWaterDiagnostics(record: DirectContinuationPixel) -> vec3f {
  return vec3f(record.base.preparedColor.x + record.base.primaryHit.t * 0.125,
    record.parent.leaves[2].color.y + record.parent.fresnel * 0.25,
    record.parent.leaves[3].color.z + record.base.camPos.y * 0.5);
}` : ''}
fn setup(index: u32) {
  absorption = fixtures[index].slots[5].xyz;
  ${diagnosticPort ? 'waterSurface[2] = fixtures[index].slots[1].w;' : ''}
}
fn waterAttenuation(distance: f32) -> vec3f {
  return vec3f(1.0) / (vec3f(1.0) + absorption * max(distance, 0.0));
}
fn attenuatePrimaryWater(cam: vec3f, hit: Hit, color: vec3f) -> vec3f {
  if (cam.x > 0.5 && hit.isWater <= 0.5 && hit.t > 0.0) {
    return color * waterAttenuation(hit.t + abs(cam.y));
  }
  return color;
}
${valueCompose}
${selectedCompose}
@compute @workgroup_size(64) fn seed(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&fixtures)) { return; }
  // WGSL zero-initializes every field, including actual root-specific Hit fields.
  var record: DirectContinuationPixel;
  record.base.modeSky = fixtures[gid.x].slots[0].x;
  record.base.modeRing = fixtures[gid.x].slots[0].y;
  record.base.modeWater = fixtures[gid.x].slots[0].z;
  record.base.modeOrdinary = fixtures[gid.x].slots[0].w;
  record.base.camPos = fixtures[gid.x].slots[2].xyz;
  record.base.rd = vec3f(0.0, -1.0, 0.0);
  record.base.primaryHit.t = fixtures[gid.x].slots[3].x;
  record.base.primaryHit.isWater = fixtures[gid.x].slots[3].y;
  record.base.primaryHit.normal = vec3f(0.0, 1.0, 0.0);
  record.base.primaryHit.color = fixtures[gid.x].slots[4].xyz;
  record.base.primaryHit.reflectivity = fixtures[gid.x].slots[3].z;
  record.base.primaryHit.roughness = fixtures[gid.x].slots[3].w;
  record.base.primaryHit.sphereId = -1.0;
  record.base.preparedColor = fixtures[gid.x].slots[4].xyz;
  record.parent.exiting = fixtures[gid.x].slots[1].x;
  record.parent.fresnel = fixtures[gid.x].slots[1].y;
  record.parent.rayCount = fixtures[gid.x].slots[1].z;
  for (var leaf = 0u; leaf < 4u; leaf++) {
    record.parent.leaves[leaf].ro = fixtures[gid.x].slots[7u + leaf * 2u].xyz;
    record.parent.leaves[leaf].rd = record.base.rd;
    record.parent.leaves[leaf].hit = record.base.primaryHit;
    record.parent.leaves[leaf].inWater = fixtures[gid.x].slots[3].y;
    record.parent.leaves[leaf].waterPath = fixtures[gid.x].slots[7u + leaf * 2u].w;
    record.parent.leaves[leaf].status = 1.0;
    record.parent.leaves[leaf].color = fixtures[gid.x].slots[6u + leaf * 2u].xyz;
    record.parent.leaves[leaf].weight = fixtures[gid.x].slots[6u + leaf * 2u].w;
  }
  directStageRecords[gid.x] = record;
}
// Protocol bookends only: this fixture deliberately does not test geometry or lighting.
@compute @workgroup_size(64) fn expand() {}
@compute @workgroup_size(64) fn lighting() {}
@compute @workgroup_size(64) fn compose(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&fixtures)) { return; }
  setup(gid.x);
  let recordIndex = gid.x;
  outputs[2u * gid.x + 1u] = vec4f(directStageComposeStored(recordIndex), 1.0);
}
@compute @workgroup_size(64) fn reference(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= arrayLength(&fixtures)) { return; }
  setup(gid.x);
  outputs[2u * gid.x] = vec4f(directStageCompose(directStageRecords[gid.x]), 1.0);
}`;
  return { format: 'direct-continuation-probe-v2', shader,
    inputs: cases.flatMap(c => c.slots.flat()), input_stride: 352, record_stride: 816,
    expected: cases.map(c => referenceCompose(c.slots, { diagnosticPort })), names: cases.map(c => c.name),
    sourceRoot: root, helperPath, helperSha256: hash(readFileSync(helperPath)), sourceSha256: hash(source),
    valueComposeSha256: hash(valueCompose), storedComposeSha256: hash(storedCompose),
    structSha256: Object.fromEntries(Object.entries(structs).map(([name, text]) => [name, hash(text)])),
    omitExitAttenuation, diagnosticPort,
    scope: 'Untiled compose only; actual structs and value/indexed helpers; controlled attenuation ports and optional controlled record-dependent diagnostic port (not actual geometry diagnostics). No geometry, preparation, lighting, scene, or performance acceptance.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [root, output, ...flags] = process.argv.slice(2);
  if (!root || !output || flags.length > 1 || flags.some(flag => flag !== '--omit-exit-attenuation')) {
    throw new Error('Usage: node tools/direct-indexed-compose-fixture.mjs <source-root> <fresh.json> [--omit-exit-attenuation]');
  }
  const fixture = await buildDirectIndexedComposeFixture(root, { omitExitAttenuation: flags.length === 1 });
  writeFileSync(output, JSON.stringify(fixture), { flag: 'wx' });
  console.log(`Generated ${fixture.expected.length} compose-only cases from ${fixture.sourceRoot}`);
}
