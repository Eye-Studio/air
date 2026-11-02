import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { ray, manifest, builder, lightingBuilder, source, window: host } = await loadRayTransport('specular');
const screen = host.EngineSpecularScreenHit;
const expand = 'specular-expand.wgsl';
const marker = 'let h2 = traceScene(base.reflOrigin, base.reflDir);';
const replacement = 'let h2 = traceSpecularScreenOrWorld(base.reflOrigin, base.reflDir);';
const plain = value => JSON.parse(JSON.stringify(value));
const fn = (code, name) => builder.functionRange(code, name).text;
const base = { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
  lineLighting: false, cloudTransport: false, reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, reliefSourceCapability: 'single-point-v3' };
const build = options => manifest.buildSpecularTransportWGSL(ray, { ...base, ...options });
const profiles = ['full', 'single-point-v3', 'point-pair-v3-v4'];
const bindings = code => code.match(/@group\([^\n]+?;/g) || [];

test('default and explicit false preserve old single-point-v3 canonical source hashes', () => {
  const pins = {
    'specular-prepare.wgsl': '8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d',
    'specular-expand.wgsl': '5c06346fa8de0ca2ddc2d1dd1d2d53faa0362d6a80e232091181bba57676c8b6',
    'specular-lighting.wgsl': 'dc2e15581874ab404ccd1ea295cd39accce03859d054bd0d3516fb8c9b0ee4bc',
    'specular-solar-lighting.wgsl': '1ff94e0b2f638f4ad201bdab818a4369a922ab3d3f3485ace0dcff55e988683f',
    'specular-compose.wgsl': 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57',
  };
  const graph = build();
  assert.deepEqual(Object.keys(graph.files), Object.keys(pins));
  assert.deepEqual(plain(build({ specularScreenHit: false })), plain(graph));
  for (const [file, hash] of Object.entries(pins)) {
    assert.equal(createHash('sha256').update(graph.files[file]).digest('hex'), hash, file);
  }
  for (const reliefSourceCapability of profiles) for (const lineLighting of [false, true]) {
    const options = { reliefSourceCapability, lineLighting };
    assert.deepEqual(plain(build({ ...options, specularScreenHit: false })), plain(build(options)));
    for (const code of Object.values(build(options).files)) assert.doesNotMatch(code, /fn trySpecularScreenHit\(/);
  }
});

test('non-boolean flags and unsupported water/cloud/non-world topologies fail closed', () => {
  for (const specularScreenHit of [null, 0, 1, '', 'false', 'true', [], {}, new Boolean(false)]) {
    assert.throws(() => build({ specularScreenHit }), e => e.name === 'TypeError' && /must be boolean/.test(e.message));
  }
  for (const key of ['worldGeometry', 'primaryWater', 'cloudTransport']) {
    const valid = base[key];
    for (const value of [undefined, !valid, null, 0, 'false']) {
      assert.throws(() => build({ specularScreenHit: true, [key]: value }), /explicit clear dry world geometry/, `${key}=${value}`);
    }
  }
  const saved = host.EngineSpecularScreenHit;
  try {
    delete host.EngineSpecularScreenHit;
    assert.throws(() => build({ specularScreenHit: true }), /screen geometry builder missing/);
    assert.deepEqual(plain(build({ specularScreenHit: false })), plain(build()));
  } finally { host.EngineSpecularScreenHit = saved; }
});

test('enabled profile matrix changes only Expand and preserves all ABI and shading stages', () => {
  for (const reliefSourceCapability of profiles) for (const lineLighting of [false, true]) {
    const options = { reliefSourceCapability, lineLighting };
    const old = build(options), candidate = build({ ...options, specularScreenHit: true });
    const metadata = plain(candidate.manifest);
    assert.deepEqual(metadata.screenGeometry, {
      approximate: true, source: 'same-view primary G-buffer', fallback: 'traceScene',
    });
    delete metadata.screenGeometry;
    assert.deepEqual(metadata, plain(old.manifest));
    assert.equal(candidate.manifest.bytesPerPixel, 384);
    assert.deepEqual(Object.keys(candidate.files), Object.keys(old.files));
    for (const [file, code] of Object.entries(old.files)) {
      const selected = candidate.files[file];
      assert.deepEqual(bindings(selected), bindings(code), file);
      for (const name of Object.keys(old.manifest.layouts)) {
        const declaration = code.match(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`));
        if (declaration) assert.ok(selected.includes(declaration[0]), `${file}/${name}`);
      }
      if (file !== expand) { assert.equal(selected, code, file); continue; }
      assert.notEqual(selected, code);
      const oldMain = fn(code, 'specularMain'), newMain = fn(selected, 'specularMain');
      assert.equal(newMain, oldMain.replaceAll(marker, replacement));
      assert.ok(newMain.indexOf('recordIndex >= arrayLength') < newMain.indexOf(replacement));
      assert.ok(newMain.indexOf('base.applyReflection < 0.5') < newMain.indexOf(replacement));
      assert.match(selected, /fn traceScene\(/);
      assert.match(fn(selected, 'traceSpecularScreenOrWorld'), /if \(screenHit.t > 0.0\) \{ return screenHit; \}\s*return traceScene\(ro, rd\);/);
    }
  }
});

test('graph transform covers full dry and compact dry callsites without mutating either input', () => {
  const full = lightingBuilder.splitLightingStage(builder.createTiledSpecularTransport(
    builder.generateSpecularContinuations(source, { primaryWater: false })), 'specular');
  const compact = builder.compactOpaqueSpecularTransport(full);
  for (const input of [full, compact]) {
    const before = plain(input), output = screen.applySpecularScreenHitGraph(input);
    assert.deepEqual(plain(input), before);
    assert.notEqual(output.files, input.files);
    assert.equal(output.manifest.bytesPerPixel, input.manifest.bytesPerPixel);
    assert.equal(output.files[expand], input.files[expand].replaceAll(marker, replacement) + screen.createSpecularScreenHitWGSL());
    assert.ok(input.files[expand].includes(marker));
    assert.ok(output.files[expand].includes(replacement));
    assert.ok(!output.files[expand].includes(marker));
    for (const file of Object.keys(input.files)) if (file !== expand) assert.equal(output.files[file], input.files[file]);
    assert.throws(() => screen.applySpecularScreenHitGraph(output), /source policy changed/);
    for (const changed of ['', Array(3).fill(marker).join('\n'), input.files[expand] + '\nfn trySpecularScreenHit(']) {
      assert.throws(() => screen.applySpecularScreenHitGraph({ ...input, files: { ...input.files, [expand]: changed } }), /source policy changed|dry Specular graph/);
    }
  }
  for (const bad of [undefined, null, {}, { manifest: { primaryWater: true }, files: full.files },
    { manifest: {}, files: full.files }, { manifest: { primaryWater: false }, files: {} }]) {
    assert.throws(() => screen.applySpecularScreenHitGraph(bad), /dry Specular graph/);
  }
});

test('geometry helper uses primary G-buffer only, bounded march, secondary distance and world fallback', () => {
  assert.ok(Object.isFrozen(screen));
  const code = screen.createSpecularScreenHitWGSL();
  assert.doesNotMatch(code, /@group|@binding|var<storage|textureStore|litColor|shadeInternal|shadeHit|characterScene|characterFocus|snapshot/i);
  assert.match(fn(code, 'specularScreenProject'), /point - uCamPos\(\)/);
  assert.match(fn(code, 'specularScreenProject'), /proScreenUv\(origin, dims\)/);
  assert.match(fn(code, 'specularScreenProject'), /uEyeOffsetX\(\)/);
  assert.match(fn(code, 'specularScreenDepth'), /textureLoad\(gbufHit0, result.pixel\).w/);
  assert.match(fn(code, 'specularScreenGround'), /raw.b == 1.0 && raw.a < 0.0/);
  const hit = fn(code, 'trySpecularScreenHit');
  assert.match(hit, /step < 32/);
  assert.match(hit, /refine < 6/);
  assert.match(hit, /proCameraRay\(proScreenUv\(sample.pixel, dims\), vec2f\(0.0\), 0.0\)/);
  assert.match(hit, /let secondaryT = dot\(segment, rd\);/);
  assert.match(hit, /hit.t = secondaryT;/);
  assert.match(hit, /specularScreenGround\(pixel\)/);
  assert.match(hit, /dot\(other.normal, hit.normal\) >= 0.995/);
  assert.match(fn(code, 'traceSpecularScreenOrWorld'), /return traceScene\(ro, rd\);/);
});

test('browser and native register the shared screen helper before the manifest', () => {
  const module = 'shaders/webgpu/ray-specular-screen-hit.js';
  for (const file of ['index.html', 'native/tools/assemble-shaders.mjs']) {
    const code = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.equal(code.split(module).length - 1, 1, file);
    assert.ok(code.indexOf(module) < code.indexOf('shaders/webgpu/ray-pass-manifest.js'), file);
  }
});

const validatorCandidates = [
  fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
  'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe',
];
// An explicitly configured but broken validator is a failure, never a skip.
const validator = process.env.AIR_WGSL_VALIDATOR || validatorCandidates.find(existsSync);
test('actual Naga validates every enabled full/single-point/pair graph with line lights off/on', {
  skip: validator ? false : 'Naga validator absent; set AIR_WGSL_VALIDATOR to wgsl-validate',
}, t => {
  let count = 0;
  for (const reliefSourceCapability of profiles) for (const lineLighting of [false, true]) {
    const graph = build({ reliefSourceCapability, lineLighting, specularScreenHit: true });
    assert.match(graph.files[expand], /fn trySpecularScreenHit\(/);
    for (const [file, code] of Object.entries(graph.files)) {
      const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${reliefSourceCapability}/line=${lineLighting}/${file}\n${result.stdout}${result.stderr}`);
      count++;
    }
  }
  assert.equal(count, 30);
  t.diagnostic(`Actual Naga validated ${count} enabled graph modules; no GPU execution`);
});
