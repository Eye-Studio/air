// QA-only extraction on the published sky-fusion capture; no renderer activation.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { transformDryStageCapture } from './dry-specular-capture.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const stagePins = {
  specularPrepare: '8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d',
  specularExpand: '7e75943e8f7f1015dac3e8dcf34cf01cc97863774b86afec3aa8129970b4d09b',
  specularLighting: '1f254018f3d83ba7d7889ec84a19fb5601547137709a1f870d5cb753d61e36e0',
  specularSolarLighting: '31c5ef501037f8d16059cd4586aaf2e2da3c90770fd9619f893aa6c794e1c3f7',
  specularCompose: 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57',
};
const functionPins = {
  characterShadowHitDistance: 'fd706d6b3f5c4faf3e7cb0f120e11b64e68ef387c932eaff3c1fa3d4526bd035',
  characterShadowBlocked: '87530086815417094bbc5c5f6df0a3659faa51b47555877780fffee48d2b4bda',
  characterBvhHit: '441298daea1e25aaa9a0bd1a8655febbf6c7649556c8b475336c14ab9e43787f',
  characterBvhQuery: '17084a298a234353824235a0ad9f11b12cef722a7f1e620bd1b83ce43dac9fb7',
};
const closestHeader = 'fn characterShadowHitDistance(ro: vec3f, rd: vec3f, maxDist: f32) -> f32 {\n';
const meshBranch = `  if (u.labMaterialParams.z < -0.5) {
    return characterBvhHit(ro, rd, maxDist, i32(-u.labMaterialParams.z), i32(u.labMaterialParams.w));
  }
`;
const fallbackHeader = closestHeader.replace('characterShadowHitDistance(', 'characterShadowFallbackDistance(');
const closestCall = '  return characterShadowFallbackDistance(ro, rd, maxDist);\n}';
const blockedCall = 'return characterShadowHitDistance(ro, rd, maxDist) > 0.0;';
const tailCall = 'return characterShadowFallbackDistance(ro, rd, maxDist) > 0.0;';

// Load only the real range parser, not the shader assemblers or GPU hosts.
export function characterShadowFunctionRange() {
  const context = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  return context.window.EngineWgslModuleSelector.functionRange;
}

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Character shadow tail anchor changed');
  return source.replace(before, after);
}

function checkedRange(source, name, range) {
  if (source.split(`fn ${name}(`).length !== 2) throw Error('Character shadow function count changed');
  const result = range(source, name);
  if (!Number.isInteger(result.start) || !Number.isInteger(result.end) || result.start < 0
      || result.end <= result.start || source.slice(result.start, result.end) !== result.text
      || !result.text.startsWith(`fn ${name}(`)) throw Error('Character shadow function boundary changed');
  return result;
}

export function characterShadowTailSource(source, range = characterShadowFunctionRange()) {
  if (typeof source !== 'string' || !source) throw Error('Stage source required');
  if (/\bcharacterShadowFallbackDistance\b/.test(source)) throw Error('Character shadow tail collision');
  const names = ['characterShadowHitDistance', 'characterShadowBlocked'];
  if (!names.every(name => source.includes(`fn ${name}(`))) return source;
  const functions = Object.fromEntries(Object.entries(functionPins).map(([name, pin]) => {
    const fn = checkedRange(source, name, range);
    if (sha(fn.text) !== pin) throw Error(`Character shadow function pin changed: ${name}`);
    return [name, fn.text];
  }));
  const original = functions.characterShadowHitDistance;
  const prefix = closestHeader + meshBranch;
  if (!original.startsWith(prefix)) throw Error('Character closest mesh anchor changed');
  const tail = original.slice(prefix.length);
  const helper = fallbackHeader + tail;
  const closest = prefix + closestCall;
  const blocked = once(functions.characterShadowBlocked, blockedCall, tailCall);
  let output = once(source, original, closest + '\n\n' + helper);
  output = once(output, functions.characterShadowBlocked, blocked);
  // Fail closed if any byte outside the two wrappers and inserted helper moves.
  const restored = once(once(output, closest + '\n\n' + helper, original), blocked, functions.characterShadowBlocked);
  if (restored !== source || checkedRange(output, 'characterShadowFallbackDistance', range).text !== helper
      || checkedRange(output, 'characterBvhQuery', range).text !== functions.characterBvhQuery
      || checkedRange(output, 'characterBvhHit', range).text !== functions.characterBvhHit) {
    throw Error('Character shadow tail reversibility failed');
  }
  return output;
}

export function characterShadowTailCapture(bytes, range = characterShadowFunctionRange()) {
  return transformDryStageCapture(bytes, (code, id) => {
    if (typeof code !== 'string' || sha(code) !== stagePins[id]) throw Error(`Published capture stage pin changed: ${id}`);
    return characterShadowTailSource(code, range);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) {
    throw Error('Usage: PUBLISHED-SKY-FUSION.airspc NEW.airspc');
  }
  const output = characterShadowTailCapture(readFileSync(process.argv[2]));
  writeFileSync(process.argv[3], output, { flag: 'wx' });
  console.log(sha(output));
}
