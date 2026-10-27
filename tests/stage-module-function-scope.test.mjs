import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../shaders/webgpu/water-secondary-registration.mjs';

const root = new URL('../', import.meta.url);
const context = { window: {} };
registerWaterSecondaryGeometry(context.window);
vm.createContext(context);
const load = file => vm.runInContext(readFileSync(new URL(file, root), 'utf8'), context, { filename: file });
load('engine/water/wave-model.js');
load('shaders/webgpu/wgsl-module-selector.js');
for (const file of readdirSync(new URL('shaders/webgpu/', root)).filter(file =>
  file.startsWith('ray-') && file.endsWith('.js') && file !== 'ray-pass-manifest.js').sort()) {
  load('shaders/webgpu/' + file);
}
load('shaders/webgpu/ray-pass-manifest.js');
const { selectStageModuleSource: select } = context.window.EngineGlassTransportBuilder;
const manifest = context.window.EngineRayPassManifest;
const ray = context.window.EngineShaderChunks.webgpuRay;

// Independent offset-preserving comment scanner and call graph for projection checks.
function mask(source) {
  let depth = 0, line = false, output = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (line) {
      if (c === '\n' || c === '\r') { line = false; output += c; }
      else output += ' ';
    } else if (depth) {
      if (c === '/' && next === '*') { depth++; output += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; output += '  '; i++; }
      else output += /[\r\n]/.test(c) ? c : ' ';
    } else if (c === '/' && next === '*') { depth = 1; output += '  '; i++; }
    else if (c === '/' && next === '/') { line = true; output += '  '; i++; }
    else output += c;
  }
  assert.equal(depth, 0);
  return output;
}

function projection(source, entry) {
  const masked = mask(source), functions = new Map();
  for (const match of masked.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const open = masked.indexOf('{', match.index);
    let depth = 1, end = open + 1;
    for (; depth && end < masked.length; end++) {
      if (masked[end] === '{') depth++;
      if (masked[end] === '}') depth--;
    }
    assert.equal(depth, 0);
    const attributes = masked.slice(0, match.index).match(/(?:@\w+(?:\s*\([^()]*\))?\s*)+$/);
    functions.set(match[1], { start: attributes ? match.index - attributes[0].length : match.index,
      end, body: masked.slice(open + 1, end - 1) });
  }
  const calls = text => [...text.matchAll(/\b(\w+)\s*\(/g)]
    .map(match => match[1]).filter(name => functions.has(name));
  let globals = '', cursor = 0;
  for (const range of functions.values()) { globals += masked.slice(cursor, range.start); cursor = range.end; }
  globals += masked.slice(cursor);
  const selected = new Set(), queue = [entry, ...calls(globals)];
  while (queue.length) {
    const name = queue.pop();
    if (selected.has(name)) continue;
    selected.add(name); queue.push(...calls(functions.get(name).body));
  }
  let output = ''; cursor = 0;
  for (const [name, range] of functions) {
    if (selected.has(name)) continue;
    output += source.slice(cursor, range.start); cursor = range.end;
  }
  return { source: output + source.slice(cursor), selected, functions };
}

for (const kind of ['direct', 'glass', 'specular', 'glossy']) {
  const name = kind[0].toUpperCase() + kind.slice(1);
  const build = manifest['build' + name + 'TransportWGSL'];
  const original = build(ray, { maxSpheres: 32, pruneStageFunctions: false });
  const candidate = build(ray, { maxSpheres: 32 });
  test(kind + ' graph retains exact manifest and non-file metadata', () => {
    assert.deepEqual(JSON.parse(JSON.stringify({ ...candidate, files: null })),
      JSON.parse(JSON.stringify({ ...original, files: null })));
    assert.deepEqual(Object.keys(candidate.files), Object.keys(original.files));
    assert.equal(manifest.buildRayPassWGSL(ray, kind, { maxSpheres: 32 }),
      manifest.buildRayPassWGSL(ray, kind, { maxSpheres: 32, pruneStageFunctions: false }));
    const untiled = context.window['Engine' + name + 'TransportBuilder']['generate' + name + 'Continuations'](
      manifest.buildRayPassWGSL(ray, kind, { maxSpheres: 32 }));
    const tiled = kind === 'glass' ? ray.createTiledGlassTransport(untiled)
      : context.window['Engine' + name + 'TransportBuilder']['createTiled' + name + 'Transport'](untiled);
    let diagnostic = ['direct', 'glass', 'specular'].includes(kind)
      ? context.window.EngineLightingStageBuilder.splitLightingStage(tiled, kind) : tiled;
    if (kind === 'direct') diagnostic = context.window.EngineLightingStageBuilder.splitSolarVisibility(diagnostic, kind);
    assert.deepEqual(original, diagnostic, 'diagnostic output retains the full unpruned production graph');
  });
  for (const [file, source] of Object.entries(original.files)) {
    test(file + ' is an exact reachable-function projection', t => {
      const expected = projection(source, original.manifest.entryPoint);
      assert.equal(candidate.files[file], expected.source);
      assert.equal(select(candidate.files[file], original.manifest.entryPoint), candidate.files[file]);
      assert.ok(expected.selected.size < expected.functions.size);
      for (const name of expected.selected) {
        const range = expected.functions.get(name);
        assert.ok(candidate.files[file].includes(source.slice(range.start, range.end)), name);
      }
      assert.ok(Buffer.byteLength(candidate.files[file]) < Buffer.byteLength(source));
      t.diagnostic(`${Buffer.byteLength(source)} -> ${Buffer.byteLength(candidate.files[file])} bytes; `
        + `${expected.selected.size}/${expected.functions.size} functions`);
    });
  }
}

test('transitive calls, global initializer roots, constructors and nested comments', () => {
  const source = `struct S { x: f32, }
alias Scalar = f32;
const init = globalRoot();
fn globalRoot() -> f32 { return 2.0; }
fn leaf() -> Scalar { /* outer /* unused() } */ */ return Scalar(1.0); }
fn middle() -> S { return S(leaf()); }
fn unused() { let a = vec3<f32>(1.0); }
@compute @workgroup_size(1) fn main() { let s = middle(); // unused()
}`;
  assert.equal(select(source, 'main'), source.replace('fn unused() { let a = vec3<f32>(1.0); }', ''));
  assert.equal(select('fn leaf() {} fn main() { leaf(); }', 'main'), 'fn leaf() {} fn main() { leaf(); }');
  const directives = 'enable f16;\nrequires readonly_and_readwrite_storage_textures;\ndiagnostic(off, derivative_uniformity);\nfn main() {}';
  assert.equal(select(directives, 'main'), directives);
  assert.equal(manifest.buildRayPassWGSL(ray, 'monolithic', { maxSpheres: 32 }),
    manifest.buildRayPassWGSL(ray, 'monolithic', { maxSpheres: 32, pruneStageFunctions: false }));
});

test('attributes remain exact when retained and cannot dangle when omitted', () => {
  const source = '@must_use fn leaf() -> f32 { return 1.0; }\n@compute @workgroup_size(1) fn main() { let x = leaf(); }';
  assert.equal(select(source, 'main'), source);
  assert.equal(select('@must_use /* nested /* x */ */ fn dead() {} fn main() {}', 'main'), ' fn main() {}');
  assert.equal(select('@vertex fn unused() {}\n@compute @workgroup_size(1) fn main() {}', 'main'),
    '\n@compute @workgroup_size(1) fn main() {}');
  assert.throws(() => select('@unknown fn unused() {} fn main() {}', 'main'), /Unsupported.*attribute/);
});

test('unknown calls in omitted bodies, duplicate/colliding declarations and malformed modules fail closed', () => {
  for (const source of [
    'fn dead() { missing(); } fn main() {}',
    'fn dead() { missing<f32>(); } fn main() {}',
    'fn dead() { missing<array<f32, (2)>>(); } fn main() {}',
    'fn dead() { missing<array<vec2<f32>, (1 << 2)>>(); } fn main() {}',
    'fn main() {} fn main() {}',
    'struct S { x: f32, } fn S() {} fn main() {}',
    'const main = 1; fn main() {}',
    'fn normalize() {} fn main() {}',
    'fn main {}', 'fn main( {}', 'fn main() {', 'fn main() { ] }',
    'fn main() -> f32; {}', 'fn main() -> {}', 'fn main() { fn nested() {} }',
    'struct S {} garbage fn main() {}', 'alias S; fn main() {}',
    'const x = 1', 'var<storage x; fn main() {}',
    '@workgroup_size(1 fn main() {}', '/* unclosed',
  ]) assert.throws(() => select(source, 'main'), undefined, source);
  assert.throws(() => select('fn other() {}', 'main'), /Missing.*entry/);
  assert.throws(() => select(null, 'main'), /requires/);
  assert.throws(() => select('fn main() {}', 'main()'), /requires/);
});

test('nested template expressions retain constructors and inner function calls', () => {
  const source = 'fn count() -> u32 { return 2u; } fn main() { let a = array<f32, (count())>(); let b = array<vec2<f32>, (1 << 2)>(); }';
  assert.equal(select(source, 'main'), source);
  assert.throws(() => select('fn dead() { let a = array<f32, (missing())>(); } fn main() {}', 'main'), /Unknown.*missing/);
});
