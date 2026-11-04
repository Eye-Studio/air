import { mkdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..'), out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw Error('Absolute NEW QA directory required');
await mkdir(out);
const sources = [];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
for (const [target, source] of Object.entries({
  'index.html': 'tests/relief-world-query-gpu.html',
  'relief-world-frame.js': 'engine/terrain/relief-world-frame.js',
  'relief-world-query.mjs': 'engine/terrain/relief-world-query.mjs',
})) {
  const bytes = await readFile(path.join(root, source));
  await copyFile(path.join(root, source), path.join(out, target));
  sources.push({ source, target, sha256: sha(bytes) });
}
const source = await readFile(path.join(root, 'shaders/webgpu/global-relief.js'), 'utf8');
function extract(name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start);
  if (start < 0 || open < 0 || source.indexOf(`fn ${name}(`, start + 1) >= 0) throw Error(`Unique function ${name} required`);
  let depth = 1, end = open + 1;
  for (; end < source.length && depth; end++) { if (source[end] === '{') depth++; else if (source[end] === '}') depth--; }
  if (depth) throw Error('Unterminated production function');
  return source.slice(start, end);
}
const body = ['globalReliefRadialAltitude', 'globalReliefDirection', 'globalReliefLatLon'].map(extract).join('\n');
const shader = `@group(0) @binding(0) var<storage,read> inputs: array<vec4f>;
@group(0) @binding(1) var<storage,read_write> results: array<vec4f>;
var<private> current: u32;
fn uCamPos() -> vec3f { return inputs[current*4u].xyz; }
fn uCameraHeight() -> f32 { return inputs[current*4u].w; }
fn uBodyCenter() -> vec3f { return inputs[current*4u+1u].xyz; }
fn uGravityBodyRadius() -> f32 { return inputs[current*4u+1u].w; }
${body}
@compute @workgroup_size(64) fn cs(@builtin(global_invocation_id) id: vec3u) {
 if(id.x >= arrayLength(&results)){return;} current=id.x;
 let p=inputs[current*4u+2u].xyz+inputs[current*4u+3u].xyz*inputs[current*4u+2u].w;
 let ll=globalReliefLatLon(globalReliefDirection(p));
 results[current]=vec4f(globalReliefRadialAltitude(p),ll,1.0);
}`;
await writeFile(path.join(out, 'production-query.wgsl'), shader);
sources.push({ source: 'shaders/webgpu/global-relief.js', sha256: sha(source), extractedSha256: sha(body), shaderSha256: sha(shader) });
await writeFile(path.join(out, 'sources.json'), JSON.stringify({ scope: 'actual world-query arithmetic, engineering envelopes only; no terrain root or FPS acceptance', sources }, null, 2));
console.log(JSON.stringify({ out, sources: sources.length }));
