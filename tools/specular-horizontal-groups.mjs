// Research-only capture transform. Never imported by the game or shader build.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const oldGroup = '@workgroup_size(8, 8)';
const tileGuard = 'if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { return vec2i(-1, -1); }';
const imageGuard = 'if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
const check = (ok, message) => { if (!ok) throw Error(message); };
function executableText(code) {
  let depth = 0, line = false, text = '';
  for (let i = 0; i < code.length; i++) {
    const pair = code.slice(i, i + 2), c = code[i];
    if (line) { if (c === '\n') line = false; continue; }
    if (pair === '/*') { depth++; i++; text += ' '; continue; }
    if (depth) { if (pair === '*/') { depth--; i++; } continue; }
    if (pair === '//') { line = true; i++; text += ' '; continue; }
    text += c;
  }
  check(depth === 0, 'Unterminated WGSL comment');
  return text;
}
function functionText(code, name) {
  const declarations = [...code.matchAll(new RegExp(`\\bfn\\s+${name}\\s*\\(`, 'g'))];
  check(declarations.length === 1, 'Unique padding function declaration required');
  const start = declarations[0].index, open = code.indexOf('{', start);
  check(open >= 0, 'Padding function body required');
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    if (code[i] === '}' && --depth === 0) return code.slice(start, i + 1).replace(/\s+/g, '');
  }
  throw Error('Unterminated padding function body');
}

export function horizontalSpecularGroups(bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 16 && bytes.subarray(0, 8).toString() === 'AIRSPC01', 'Capture framing');
  const jsonLength = bytes.readUInt32LE(8), payloadLength = bytes.readUInt32LE(12);
  check(jsonLength <= 16 * 1024 * 1024 && bytes.length === 16 + jsonLength + payloadLength, 'Capture extent');
  const meta = JSON.parse(bytes.subarray(16, 16 + jsonLength));
  check(meta.schemaVersion === 1 && meta.kind === 'single-frame-specular-capture'
    && meta.transport?.plan?.recordStride === 384 && meta.transport.passGrouping === 'grouped', 'Dry grouped Specular ABI');
  const stages = meta.manifest?.stages;
  check(Array.isArray(stages) && stages.length === 5
    && stages.every((s, i) => s.id === ids[i] && s.entryPoint === 'specularMain'), 'Canonical five-stage order');
  for (const stage of stages) {
    const code = stage.code;
    check(typeof code === 'string' && code.split(oldGroup).length === 2
      && [...code.matchAll(/@compute\b/g)].length === 1
      && [...code.matchAll(/@workgroup_size\b/g)].length === 1
      && [...code.matchAll(/\bfn\s+specularMain\s*\(/g)].length === 1
      && code.includes(`@compute ${oldGroup}\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {`),
    'Canonical workgroup entry');
    const builtins = [...code.matchAll(/@builtin\(\s*(\w+)\s*\)/g)].map(m => m[1]);
    check(builtins.length === 1 && builtins[0] === 'global_invocation_id'
      && !/var\s*<\s*workgroup|\b(?:workgroupBarrier|storageBarrier|textureBarrier|workgroupUniformLoad|atomic\w*|subgroup\w*)\b/.test(code),
    'Invocation-independent stage required');
    // The changed padding must still leave all extra invocations inert.
    const executable = executableText(code);
    const pixelFunction = `fn glassTilePixel(gid: vec3u) -> vec2i { ${tileGuard}
      return proPixelCoord(vec3u(gid.xy + glassTile.origin, 0u)); }`.replace(/\s+/g, '');
    const entryPrefix = `fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
      let pixel = glassTilePixel(gid); let dims = textureDimensions(gbufHit0); ${imageGuard}`.replace(/\s+/g, '');
    check(functionText(executable, 'glassTilePixel') === pixelFunction
      && functionText(executable, 'specularMain').startsWith(entryPrefix), 'Tile and image padding guards required');
    stage.code = code.replace(oldGroup, '@workgroup_size(32, 1)');
  }
  const tiles = meta.transport.plan.tiles;
  check(Array.isArray(tiles) && tiles.length > 0 && tiles.length <= 4096, 'Bounded tile plan');
  for (const tile of tiles) {
    check(Number.isInteger(tile.width) && tile.width > 0 && tile.width <= 256
      && Number.isInteger(tile.height) && tile.height > 0 && tile.height <= 256
      && tile.workgroupsX === Math.ceil(tile.width / 8)
      && tile.workgroupsY === Math.ceil(tile.height / 8), 'Canonical tile dispatch');
    tile.workgroupsX = Math.ceil(tile.width / 32);
    tile.workgroupsY = tile.height;
  }
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.from(bytes.subarray(0, 16));
  header.writeUInt32LE(json.length, 8);
  return Buffer.concat([header, json, bytes.subarray(16 + jsonLength)]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 4 || process.argv[2] === process.argv[3]) throw Error('Usage: SOURCE.airspc NEW.airspc');
  writeFileSync(process.argv[3], horizontalSpecularGroups(readFileSync(process.argv[2])), { flag: 'wx' });
}
