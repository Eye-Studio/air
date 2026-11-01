import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { resolve, join, dirname, basename, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const sharedSource = read('tools/stage-parent-fine-compile.mjs');
const exclusiveSource = read('tools/stage-planet-mesh-exclusive-compile.mjs');
const template = read('tests/parent-fine-compile.html');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const blob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const revision = '7'.repeat(40);
const matchedFallback = 'fn planetMeshCanonicalBodyHit() {}\nfn specularMain() {}';

function definition(source, name) {
  const match = new RegExp('(?:export )?async function ' + name + '\\([^\\n]*\\)\\s*\\{').exec(source);
  assert.ok(match, name);
  const open = match.index + match[0].lastIndexOf('{');
  let depth = 1, end = open + 1;
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0);
  return source.slice(match.index, end).replace(/^export /, '');
}
function evaluate(source, name, dependencies) {
  return new Function(...Object.keys(dependencies), source + '\nreturn ' + name + ';')(...Object.values(dependencies));
}

function frozenHarness({ drift = false, extra = false } = {}) {
  const root = resolve('mock-live-source'), temporary = resolve('mock-temp');
  const frozen = join(temporary, 'air-parent-fine-compile-owned');
  const paths = ['shaders/webgpu/ray-pass-manifest.js', 'shaders/webgpu/overview-relief-source.mjs',
    'shaders/webgpu/planet-mesh-body-adapter.mjs', 'rhi/webgpu-pro-pipelines.js',
    'tests/helpers/ray-transport.mjs', 'engine/water/wave-model.js'];
  const original = new Map(paths.map(path => [path, Buffer.from('// pinned ' + path + '\n')]));
  const files = new Map(paths.map(path => [join(root, path), Buffer.from(original.get(path).toString().replaceAll('\n', '\r\n'))]));
  if (drift) files.set(join(root, paths[0]), Buffer.from('different shader'));
  const events = [], defaultResult = { legacy: true };
  const build = evaluate(definition(sharedSource, 'buildParentFineCompileFixture'), 'buildParentFineCompileFixture', {
    resolve, join, dirname, basename, sep, Buffer, createHash, sha,
    tmpdir: () => temporary,
    execFileSync: (_, args) => args[0] === 'rev-parse' ? revision + '\n'
      : paths.map(path => `100644 blob ${blob(original.get(path))}\t${path}\0`).join(''),
    readFile: async path => { assert.ok(files.has(path), path); return files.get(path); },
    readdir: async () => ['ray-pass-manifest.js', ...(extra ? ['ray-unpinned.js'] : [])],
    mkdtemp: async prefix => { assert.equal(prefix, join(temporary, 'air-parent-fine-compile-')); events.push('create'); return frozen; },
    mkdir: async () => {},
    writeFile: async (path, bytes, options) => {
      assert.equal(options.flag, 'wx'); assert.ok(!files.has(path)); files.set(path, Buffer.from(bytes)); events.push('copy');
    },
    rm: async (path, options) => { assert.equal(path, frozen); assert.deepEqual(options, { recursive: true, force: true }); events.push('cleanup'); },
    assembleFrozenParentFine: async (path, rev, hashes) => {
      assert.equal(path, frozen); assert.equal(rev, revision); assert.equal(hashes.length, paths.length);
      events.push('default'); return defaultResult;
    },
  });
  return { build, root, frozen, files, original, events, defaultResult };
}

test('shared freeze awaits custom assembly with verified owned LF bytes before cleanup', async () => {
  const h = frozenHarness();
  const result = await h.build(h.root, revision, { assemble: async (root, rev, hashes) => {
    assert.equal(root, h.frozen); assert.notEqual(root, h.root); assert.equal(rev, revision);
    assert.ok(!h.events.includes('cleanup'));
    for (const entry of hashes) {
      assert.equal(entry.gitBlob, blob(h.original.get(entry.path)));
      assert.equal(entry.sha256, sha(h.files.get(join(root, entry.path))));
      assert.deepEqual(h.files.get(join(root, entry.path)), h.original.get(entry.path));
    }
    h.files.set(join(h.root, hashes[0].path), Buffer.from('concurrent live edit'));
    assert.equal(sha(h.files.get(join(root, hashes[0].path))), hashes[0].sha256);
    await Promise.resolve(); assert.ok(!h.events.includes('cleanup'));
    h.events.push('assembled'); return 'owned-result';
  } });
  assert.equal(result, 'owned-result');
  assert.deepEqual(h.events.slice(-2), ['assembled', 'cleanup']);
});

test('shared default and empty options retain the original assembler; throw still cleans owned copy', async () => {
  for (const args of [[], [{}]]) {
    const h = frozenHarness();
    assert.equal(await h.build(h.root, revision, ...args), h.defaultResult);
    assert.deepEqual(h.events.slice(-2), ['default', 'cleanup']);
  }
  const h = frozenHarness(), error = Error('assembler failure');
  await assert.rejects(h.build(h.root, revision, { assemble: async () => { throw error; } }), e => e === error);
  assert.equal(h.events.at(-1), 'cleanup');
  assert.match(definition(sharedSource, 'assembleFrozenParentFine'), /specializeParentFineReliefSource/);
  assert.match(definition(sharedSource, 'assembleFrozenParentFine'), /\['candidate',candidate\],\['reference',reference\]/);
});

test('bad callback/revision, source drift and unpinned discovery fail before frozen allocation', async () => {
  for (const assemble of [null, false, 'function']) {
    const h = frozenHarness(); await assert.rejects(h.build(h.root, revision, { assemble }), /assembler required/);
    assert.deepEqual(h.events, []);
  }
  for (const [options, rev, expected] of [[{}, 'HEAD', /Exact source commit/],
    [{ drift: true }, revision, /Frozen source drift/], [{ extra: true }, revision, /Extra discovered shader/]]) {
    const h = frozenHarness(options); await assert.rejects(h.build(h.root, rev), expected); assert.deepEqual(h.events, []);
  }
});

async function exclusiveAssembly(code = 'fn planetMeshLeafQuery() {}\n@compute @workgroup_size(1) fn specularMain() {}') {
  const root = resolve('owned-frozen-exclusive'), imports = [], reads = [], sourceHashes = [{ path: 'owned', sha256: 'proof' }];
  const ray = {}, target = {}, calls = [];
  const manifest = { PRO_RENDER_CORE_ORDER: [], PRO_RENDER_REFLECTION_ORDER: [], PRO_RENDER_OPTIONAL_ORDER: [],
    buildSpecularTransportWGSL(actualRay, params) {
    assert.equal(actualRay, ray); assert.equal(target.registered, true); calls.push(params);
    return { files: { 'specular-solar-lighting.wgsl': params.planetMeshExclusive ? code : matchedFallback,
      'unused.wgsl': 'not selected' } };
  } };
  const assemblerSource = definition(exclusiveSource, 'assembleFrozenExclusive');
  assert.equal((assemblerSource.match(/await import\(/g) ?? []).length, 2);
  const assemble = evaluate(assemblerSource.replaceAll('await import(', 'await loadModule('), 'assembleFrozenExclusive', {
    join, pathToFileURL, sha, vm,
    loadModule: async url => {
      imports.push(url.href);
      if (url.href === pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')).href) {
        return { loadRayTransport: async kind => { assert.equal(kind, 'specular'); return { ray, manifest, window: target }; } };
      }
      assert.equal(url.href, pathToFileURL(join(root, 'shaders/webgpu/planet-mesh-body-adapter.mjs')).href);
      return { registerPlanetMeshBodyAdapter: window => { assert.equal(window, target); window.registered = true; } };
    },
    readFile: async (path, encoding) => {
      reads.push(path); assert.equal(path, join(root, 'rhi/webgpu-pro-pipelines.js')); assert.equal(encoding, 'utf8');
      return read('rhi/webgpu-pro-pipelines.js');
    },
  });
  const fixture = await assemble(root, revision, sourceHashes);
  return { fixture, imports, reads, root, sourceHashes, calls, assemble };
}

test('exclusive builder delegates only to shared freeze; assembler loads both modules and real RHI from frozen root', async () => {
  const marker = async () => {};
  const build = evaluate(definition(exclusiveSource, 'buildPlanetMeshExclusiveCompileFixture'), 'buildPlanetMeshExclusiveCompileFixture', {
    assembleFrozenExclusive: marker,
    buildParentFineCompileFixture: async (root, rev, options) => {
      assert.equal(root, 'supplied-root'); assert.equal(rev, revision); assert.equal(options.assemble, marker); return 'delegated';
    },
  });
  assert.equal(await build('supplied-root', revision), 'delegated');
  assert.doesNotMatch(exclusiveSource, /^import .*from ['"]\.\.\/(?:tests|shaders)\//m);
  assert.doesNotMatch(exclusiveSource, /base\.sourceHashes|Source drift during exclusive assembly/);
  const { fixture: f, imports, sourceHashes, calls } = await exclusiveAssembly();
  assert.equal(imports.length, 2); assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(p => p.planetMeshExclusive), [true, false]);
  assert.deepEqual(calls[1], { ...calls[0], planetMeshExclusive: false });
  assert.equal(calls[0], f.params);
  assert.equal(f.sourceHashes, sourceHashes); assert.equal(f.revision, revision);
  assert.equal(f.params.planetMeshAggregate, true); assert.equal(f.params.planetMeshExclusive, true);
  assert.equal(f.params.worldGeometry, true); assert.equal(f.params.reliefDirectionalBounds, false);
  assert.deepEqual(f.requiredLimits, { maxStorageBuffersPerShaderStage: 8, maxStorageTexturesPerShaderStage: 7 });
  assert.deepEqual(Array.from(f.layouts[0].filter(x => x.buffer?.type.includes('storage')), x => x.binding), [1, 6, 7, 12, 16, 17, 18]);
  assert.deepEqual(f.layouts[2], [{ binding: 0, visibility: 4, buffer: { type: 'storage' } },
    { binding: 1, visibility: 4, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } }]);
  assert.equal(f.passes.length, 1); assert.equal(f.passes[0].id, 'exclusive-mesh');
  assert.equal(f.passes[0].entryPoint, 'specularMain'); assert.equal(f.passes[0].sha256, sha(f.passes[0].code));
  assert.equal(f.referenceSource.sha256, sha(matchedFallback));
  assert.equal(f.referenceSource.bytes, matchedFallback.length);
  assert.equal(f.referenceSource.compiled, false);
  assert.match(f.referenceSource.scope, /not authenticated as the historical525s runtime module/);
  assert.notEqual(f.passes[0].sha256, f.referenceSource.sha256);
  assert.ok(!('code' in f.referenceSource));
});

test('exclusive assembler rejects missing mesh query and retained canonical definitions', async () => {
  for (const code of ['fn specularMain() {}',
    'fn planetMeshLeafQuery() {}\nfn planetMeshCanonicalBodyHit() {}',
    'fn planetMeshLeafQuery() {}\nfn intersectGlobalReliefDistance() {}']) {
    await assert.rejects(exclusiveAssembly(code), /still contains canonical intersection/);
  }
});

async function stagedFixture() {
  const { fixture } = await exclusiveAssembly();
  const root = resolve('mock-own-tool-root'), writes = new Map();
  const source = definition(exclusiveSource, 'stagePlanetMeshExclusiveCompile')
    .replaceAll('import.meta.dirname', 'moduleDir').replaceAll('import.meta.url', 'moduleURL');
  const stage = evaluate(source, 'stagePlanetMeshExclusiveCompile', {
    resolve, join, sha, moduleDir: join(root, 'tools'), moduleURL: pathToFileURL(join(root, 'tools/stage-planet-mesh-exclusive-compile.mjs')).href,
    buildPlanetMeshExclusiveCompileFixture: async (actual, rev) => { assert.equal(actual, root); assert.equal(rev, revision); return fixture; },
    mkdir: async () => {}, readFile: async () => template,
    writeFile: async (path, bytes, options) => { assert.equal(options.flag, 'wx'); assert.ok(!writes.has(path)); writes.set(path, bytes); },
  });
  await assert.rejects(stage(resolve('wrong-root'), revision, resolve('mock-output')), /own verified worktree/);
  assert.equal(writes.size, 0);
  const out = resolve('mock-output'), result = await stage(root, revision, out);
  const json = writes.get(join(out, 'exclusive-mesh-compile.json'));
  const html = writes.get(join(out, 'exclusive-mesh-compile.html'));
  assert.equal(writes.size, 2); assert.equal(result.fixtureSHA256, sha(json));
  assert.ok(html.includes(sha(json))); assert.ok(!html.includes('__FIXTURE_SHA256__'));
  assert.ok(html.includes('./exclusive-mesh-compile.json')); assert.ok(!html.includes('./parent-fine-compile.json'));
  assert.ok(html.includes('Compile exclusive mesh once'));
  return { fixture, json, html };
}

test('stager publishes one authenticated candidate with exclusive names and refuses foreign root', stagedFixture);

async function runHost({ fixture, json, html }, { corrupt = false, failure = false } = {}) {
  let click, devices = 0, pipelines = 0, destroyed = 0;
  const output = { textContent: '' }, button = { disabled: false, addEventListener: (_, fn) => { click = fn; } };
  const device = { lost: new Promise(() => {}), addEventListener() {}, pushErrorScope() {},
    createBindGroupLayout: descriptor => descriptor, createPipelineLayout: descriptor => descriptor,
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createComputePipelineAsync: async ({ compute }) => { pipelines++; assert.equal(compute.entryPoint, 'specularMain'); if (failure) throw Error('mock compile rejected'); },
    popErrorScope: async () => null, destroy: () => { destroyed++; } };
  const bytes = Buffer.from(corrupt ? json + ' ' : json);
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  assert.doesNotMatch(script, /\b(?:dispatchWorkgroups|submit|createCommandEncoder)\s*\(/);
  vm.runInNewContext(script, { document: { querySelector: key => key === '#run' ? button : output },
    location: { hostname: 'localhost' }, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, performance,
    fetch: async path => { assert.equal(path, './exclusive-mesh-compile.json'); return { ok: true,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }; },
    navigator: { gpu: { requestAdapter: async () => ({ limits: fixture.requiredLimits,
      requestDevice: async () => { devices++; return device; } }) } },
  });
  await click(); await click();
  return { report: JSON.parse(output.textContent), devices, pipelines, destroyed };
}

test('staged harness mocks compile exactly one pipeline once, then retire device without dispatch', async () => {
  const h = await runHost(await stagedFixture());
  assert.equal(h.report.status, 'PASS'); assert.equal(h.report.results.length, 1);
  assert.equal(h.report.results[0].id, 'exclusive-mesh');
  assert.equal(h.devices, 1); assert.equal(h.pipelines, 1); assert.equal(h.destroyed, 1);
});

test('staged harness rejects fixture mutation before device allocation and retires compiler failures', async () => {
  const staged = await stagedFixture();
  const corrupt = await runHost(staged, { corrupt: true });
  assert.equal(corrupt.report.status, 'FAIL'); assert.match(corrupt.report.failure, /Fixture contract provenance/);
  assert.equal(corrupt.devices, 0); assert.equal(corrupt.pipelines, 0);
  const failure = await runHost(staged, { failure: true });
  assert.equal(failure.report.status, 'FAIL'); assert.match(failure.report.failure, /mock compile rejected/);
  assert.equal(failure.pipelines, 1); assert.equal(failure.destroyed, 1);
});
