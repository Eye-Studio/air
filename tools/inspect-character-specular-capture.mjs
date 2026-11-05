import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { deriveSceneAbi } from '../native/tools/scene-abi.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, message) => { if (!ok) throw Error(`Character inventory: ${message}`); };
const integer = n => Number.isSafeInteger(n) && Math.abs(n) <= 0x7fffffff;
const functions = ['uCharacterPrimaryVisible', 'characterTriCount', 'traceCharacter',
  'characterBvhQuery', 'characterBvhHit', 'characterShadowHitDistance',
  'characterShadowBlocked', 'characterBvhLineVisibility', 'characterBvhLineVisibilityFast'];

// WGSL block comments nest; commented-out functions must not count as declarations.
function staticSource(source) {
  let result = '', depth = 0;
  for (let i = 0; i < source.length; i++) {
    const pair = source.slice(i, i + 2);
    if (pair === '/*') { depth++; i++; result += ' '; }
    else if (depth && pair === '*/') { depth--; i++; }
    else if (!depth && pair === '//') {
      while (i < source.length && source[i] !== '\n') i++;
      result += '\n';
    } else if (!depth) result += source[i];
  }
  check(depth === 0, 'unterminated shader comment');
  return result;
}

export function inventoryCharacterSpecularCapture(capture) {
  const semanticAdmission = validateSpecularCapture(capture);
  const layouts = capture.manifest.stages.map(stage => deriveSceneAbi(stage.code).structs.FrameUniforms);
  check(layouts.every(layout => JSON.stringify(layout) === JSON.stringify(layouts[0])), 'stage uniform ABI mismatch');
  const layout = layouts[0];
  const uniform = capture.inputs.find(r => r.id === 'group0:0');
  const character = capture.inputs.find(r => r.id === 'group0:7');
  check(uniform?.descriptor.kind === 'buffer' && uniform.descriptor.size >= layout.sizeBytes, 'uniform extent');
  const bytes = uniform.parts[0].bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offsets = {};
  const field = (name, lane) => {
    const member = layout.members.find(m => m.name === name);
    check(member?.type === 'vec4f', `missing uniform field ${name}`);
    const offset = member.offsetBytes + lane * 4;
    offsets[`${name}.${'xyzw'[lane]}`] = offset;
    return view.getFloat32(offset, true);
  };
  const visible = field('cameraUp', 3), legacyTriCount = field('characterParams', 0);
  const count = field('labMaterialParams', 2), base = field('labMaterialParams', 3);
  check(visible === 0 || visible === 1, 'characterPrimaryVisible must be 0 or 1');
  check(integer(legacyTriCount) && legacyTriCount >= 0 && integer(count) && integer(base) && base >= 0,
    'nonfinite/fractional/out-of-range character metadata');
  check(!character || character.descriptor.kind === 'buffer', 'character binding kind');
  const data = character?.parts[0].bytes;
  const words = data ? new DataView(data.buffer, data.byteOffset, data.byteLength) : null;
  const range = (start, length) => check(start >= 0 && Number.isSafeInteger(start + length)
    && (start + length) * 4 <= (data?.byteLength ?? 0), 'character packet bounds');
  range(0, legacyTriCount * 16);
  let shadowBvh = { nodeCount: 0, nodeBaseFloats: null, triangleBaseFloats: null, triCount: 0 };
  if (count < 0) {
    const nodeCount = -count, triCount = (nodeCount + 1) / 2, nodeBase = base - nodeCount * 8;
    check(Number.isInteger(triCount), 'BVH node count must be odd');
    range(nodeBase, nodeCount * 8 + triCount * 16);
    const leaves = new Set();
    for (let n = 0; n < nodeCount; n++) {
      const at = (nodeBase + n * 8) * 4;
      const escape = words.getFloat32(at + 12, true), tri = words.getFloat32(at + 28, true);
      check(integer(escape) && escape > n && escape <= nodeCount && integer(tri)
        && tri >= -1 && tri < triCount, 'BVH integral escape/triangle metadata');
      for (let axis = 0; axis < 3; axis++) {
        const lo = words.getFloat32(at + axis * 4, true), hi = words.getFloat32(at + 16 + axis * 4, true);
        check(Number.isFinite(lo) && Number.isFinite(hi) && lo <= hi, 'BVH finite bounds');
      }
      if (tri >= 0) { check(!leaves.has(tri), 'duplicate BVH triangle'); leaves.add(tri); }
    }
    check(leaves.size === triCount, 'BVH triangle coverage');
    shadowBvh = { nodeCount, nodeBaseFloats: nodeBase, triangleBaseFloats: base, triCount };
  } else if (count > 0) range(base, count * 8);
  const resource = r => r ? { id: r.id, bindingOffsetBytes: r.descriptor.offset,
    boundBytes: r.descriptor.size, sha256: hash(r.parts[0].bytes) } : null;
  return { schemaVersion: 1, kind: 'character-specular-capture-inventory', frame: capture.frame,
    semanticAdmission, uniformOffsetsBytes: offsets, characterPrimaryVisible: visible === 1,
    legacyTriCount, capsuleCount: Math.max(0, count), shadowBvh,
    resources: { uniform: resource(uniform), character: resource(character) },
    stages: capture.manifest.stages.map(stage => {
      const source = staticSource(stage.code);
      return { id: stage.id, sourceSha256: hash(stage.code), staticFunctionDeclarations: Object.fromEntries(
        functions.map(name => [name, new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(source)])) };
    }),
    limits: 'CPU packet admission and static function declarations only; not runtime reachability, WGSL compilation, GPU execution, visual or measured-performance evidence.' };
}

export function inspectCharacterSpecularCapture(bytes) {
  return { ...inventoryCharacterSpecularCapture(decodeSpecularCapture(bytes)), fileBytes: bytes.byteLength,
    fileSha256: hash(bytes) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || process.argv.length > 4) throw Error('Usage: node tools/inspect-character-specular-capture.mjs FILE [OUTPUT.json]');
  const report = JSON.stringify(inspectCharacterSpecularCapture(await readFile(input)), null, 2) + '\n';
  if (output) await writeFile(output, report);
  process.stdout.write(report);
}
