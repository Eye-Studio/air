import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function surveyBoxMaterialWords(uniforms, boxes) {
  if (!(uniforms instanceof Uint8Array) || uniforms.byteLength < 128
      || !(boxes instanceof Uint8Array) || boxes.byteLength !== 32 * 24 * 4)
    throw Error('Uniform and 32-slot box extents required');
  const u = new DataView(uniforms.buffer, uniforms.byteOffset, uniforms.byteLength);
  const b = new DataView(boxes.buffer, boxes.byteOffset, boxes.byteLength);
  const active = u.getFloat32(124, true);
  if (!Number.isInteger(active) || active < 0 || active > 32) throw Error('Box count');
  const materials = Array.from({ length: active }, (_, i) => b.getFloat32((i * 24 + 20) * 4, true));
  if (!materials.every(Number.isFinite)) throw Error('Finite material IDs required');
  return { active, materials, earlyReturnBoxes: materials.filter(v => v < .5).length,
    materialBodyEligibleBoxes: materials.filter(v => v >= .5).length };
}

export async function surveyBoxMaterials(input) {
  const bytes = await readFile(input), captureSha256 = sha(bytes);
  if (captureSha256 !== '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596')
    throw Error('Pinned frame217 capture required');
  const capture = decodeSpecularCapture(bytes); validateSpecularCapture(capture);
  const get = id => {
    const resources = capture.inputs.filter(r => r.id === id);
    if (resources.length !== 1 || resources[0].descriptor.offset !== 0 || resources[0].parts.length !== 1)
      throw Error('Unique complete buffer required: ' + id);
    return resources[0].parts[0].bytes;
  };
  const expand = capture.manifest.stages.filter(s => s.id === 'specularExpand');
  if (expand.length !== 1) throw Error('Unique Expand stage required');
  const entry = 'fn applyLabBoxMaterial(hit: ptr<function, Hit>, pos: vec3f, b: BoxPrim) {';
  const source = expand[0].code, start = source.indexOf(entry), end = source.indexOf('\n}', start) + 2;
  const material = source.slice(start, end);
  const materialSha256 = sha(material);
  if (start < 0 || source.split(entry).length !== 2 || materialSha256 !==
      'fbde4b15a7fe095f43e787739be158230a13095347c33be0b4e0b2467a7a2477') throw Error('Material source drift');
  return { schema: 1, captureSha256, expandSha256: sha(source), materialSha256,
    uniformSha256: sha(get('group0:0')), boxesSha256: sha(get('group0:6')),
    ...surveyBoxMaterialWords(get('group0:0'), get('group0:6')),
    scope: 'Captured material-ID reachability only; no ray hit counts, GPU timing or FPS attribution',
    limits: 'Does not prove box intersection, call/branch/register or compilation cost is zero; not a lab-scene census' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [input, output] = process.argv.slice(2);
  if (![input, output].every(p => p && path.isAbsolute(p))) throw Error('Absolute capture and new output paths required');
  const report = await surveyBoxMaterials(input);
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
}
