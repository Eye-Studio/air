import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import {restoreLegacyShadowQueryAssembler} from './helpers/rocket-render-host-revision.mjs';
import {restorePreRgbHostSource} from './helpers/rgb-atmosphere-history.mjs';

const root = new URL('../', import.meta.url);
const base = new URL('docs/evidence/native-dof-auxiliary-20261107/', root);
const read = file => readFileSync(new URL(file, base));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const indexBytes = read('index.json');
assert.equal(indexBytes.length, 14169);
assert.equal(sha(indexBytes), '93151ef8bcc573443b06e106a778c42863438af81d929150104d2454f225a6f2');
const index = JSON.parse(indexBytes);
const passes = { outputRadiance: 'outputRadianceMain', outputResolved: 'outputMain', focusMetadata: 'focusMetadataMain' };
const profiles = ['full', 'lab', 'world-dry', 'world-dry-relief', 'world-water'];

test('all 74 historical files and eight source pins authenticate with exact reviewed forest/fog host reversals', () => {
  assert.equal(index.files.length, 74); assert.equal(new Set(index.files.map(p => p.file)).size, 74);
  for (const pin of index.files) {
    assert.doesNotMatch(pin.file, /(?:^|\/)\.\.(?:\/|$)/);
    const bytes = read(pin.file);
    assert.equal(bytes.length, pin.bytes, pin.file); assert.equal(sha(bytes), pin.sha256, pin.file);
  }
  assert.equal(index.sources.length, 8);
  for (const pin of index.sources) {
    let source = restorePreRgbHostSource(pin.path,readFileSync(new URL(pin.path, root), 'utf8'));
    if (pin.path === 'native/tools/assemble-shaders.mjs') {
      source=restoreLegacyShadowQueryAssembler(source);
      const litProfile = `  Object.freeze({
    id: 'world-dry-lit',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: true,
      orbitalGeometry: false,
    }),
  }),
`;
      assert.equal(source.split(litProfile).length, 2);
      source = source.replace(litProfile, '');
      const litPlume = 'createRocketPlumeWGSL({metricDepth:true,litSmoke:true})';
      assert.equal(source.split(litPlume).length, 2);
      source = source.replace(litPlume, 'createRocketPlumeWGSL({metricDepth:true})');
      const prepared="createLocalFogComposeWGSL({preparedView:true})";
      assert.equal(source.split(prepared).length,2,'exact prepared fog opt-in');
      source=source.replace(prepared,'createLocalFogComposeWGSL()');
      // The new forest catalog is not part of these historical 15-pipeline
      // receipts. Reverse only exact pinned additions; final old hash stays exact.
      for(const [start,end,digest]of [
        ["  Object.freeze({\n    id: 'forest',",']);','393725c9df0433f6d867603995ec0913582462e940c394df86a0f75b914e05a6'],
        ['function orbitalGeometryCapability(','function resolveOutDir','d22727e0abc0e6e3891b60f423058109ad226345190a12475edddae1dc6f2add'],
      ]){
        assert.equal(source.split(start).length,2);const a=source.indexOf(start),b=source.indexOf(end,a);
        assert.ok(b>a);assert.equal(sha(source.slice(a,b)),digest);source=source.slice(0,a)+source.slice(b);
      }
      const table="\n  + 'pub const ORBITAL_GEOMETRY_CAPABILITIES:";
      const a=source.indexOf(table),b=source.indexOf('\n\nconsole.log',a);assert.ok(a>0&&b>a);
      assert.equal(sha(source.slice(a,b)),'0c0054d91310c338c0ddb8d97ece61d09703332ba06d06f162baabb619826b6b');
      source=source.slice(0,a)+');'+source.slice(b);
      // Historical DOF receipt predates the independent local-fog output.
      // Remove exactly those two additions, not arbitrary changed host code.
      for (const addition of [
        "import { createLocalFogComposeWGSL } from '../../shaders/webgpu/local-fog-compose.mjs';\n",
        "writeFileSync(join(outDir, 'local-fog-compose.wgsl'), createLocalFogComposeWGSL());\n",
      ]) {
        assert.equal(source.split(addition).length, 2, 'one exact later fog addition');
        source = source.replace(addition, '');
      }
    }
    if (pin.path === 'native/build.rs') {
      for (const [after, before] of [
        ['assert_eq!(profiles.len(), 6);', 'assert_eq!(profiles.len(), 5);'],
        ['"world-dry" | "world-dry-lit"', '"world-dry"'],
        ['id != "forest" && id != "world-dry-lit"', 'id != "forest"'],
      ]) {
        assert.equal(source.split(after).length, 2);
        source = source.replace(after, before);
      }
      const prepared=', "../shaders/webgpu/local-fog-ray.mjs"';
      assert.equal(source.split(prepared).length,2,'exact prepared fog dependency');
      source=source.replace(prepared,'');
      const lighting=', "../shaders/webgpu/local-fog-lighting.mjs"';
      assert.equal(source.split(lighting).length,2);
      source=source.replace(lighting,'');
      const ground=', "../engine/game/forest-ground.mjs"';
      assert.equal(source.split(ground).length,2);source=source.replace(ground,'');
      const start='        let orbital_geometry = match',end='        let mut sources =';
      assert.equal(source.split(start).length,2);const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(b>a);
      assert.equal(sha(source.slice(a,b)),'1d5a9f20269678a94c40bf213b623e4f382e92fd171107604b8d1bf52edc8d6e');
      source=source.slice(0,a)+source.slice(b);
      for(const [current,previous]of [['assert_eq!(profiles.len(), 5);','assert_eq!(profiles.len(), 4);'],['"world-water" | "forest"','"world-water"']]){
        assert.equal(source.split(current).length,2);source=source.replace(current,previous);
      }
      for (const [start, end, digest] of [
        ['    for path in ["tools/export-forest-scene.mjs"', '    println!("cargo:rerun-if-changed=tools/scene-abi.mjs");', '51f078f8594d9a35909a84d0b5faabaf2a09b4cbd0a44d311c581815237fcccf'],
        ['fn validate_local_fog_wgsl(', 'fn validate_plume_wgsl(', '3778b2edbf3759fcb7c45544d89f2fe6d7c2429ace9928c6ccb91027f96d05db'],
      ]) {
        assert.equal(source.split(start).length, 2);
        const first = source.indexOf(start), last = source.indexOf(end, first);
        assert.ok(last > first);
        assert.equal(sha(source.slice(first, last)), digest, 'exact later forest/fog build block');
        source = source.slice(0, first) + source.slice(last);
      }
      const call = '    validate_local_fog_wgsl(manifest);\n';
      assert.equal(source.split(call).length, 2);
      source = source.replace(call, '');
    }
    if(pin.path==='native/src/gfx/shader_profile.rs'){
      const testStart='    #[test]\n    fn rocket_reserves_dry_lighting_before_lamps_are_uploaded()';
      const a=source.indexOf(testStart), b=source.indexOf('    #[test]\n',a+testStart.length);
      assert.ok(a>0&&b>a);
      source=source.slice(0,a)+source.slice(b);
      for(const [after,before] of [
        ['    WorldDryLit,\n',''],
        ['        } else if scene.kind() == GameSceneKind::Rocket {\n            Self::WorldDryLit\n',''],
        ['            Self::WorldDryLit => "world-dry-lit",\n',''],
        ['(GameSceneKind::Rocket, ShaderProfile::WorldDryLit)', '(GameSceneKind::Rocket, ShaderProfile::WorldDry)'],
      ]){
        assert.equal(source.split(after).length,2);
        source=source.replace(after,before);
      }
      const variant='            ShaderProfile::WorldDryLit,\n';
      assert.equal(source.split(variant).length,3);
      source=source.replaceAll(variant,'');
      // Exact reviewed Forest enum/CPU topology admission evolution. Old profile
      // WGSL remains compared literally below; this grants no new native GPU claim.
      assert.equal(sha(source),'e92c64b3e8d16e9c33d1522fada529dda263d01d43720133f45fdc7c18afd25b');
      source=read(pin.file).toString();
    }
    assert.equal(sha(source), pin.sha256, pin.path);
    assert.equal(source, read(pin.file).toString(), pin.path);
  }
  assert.match(index.scope, /no full DOF or game execution/);
});

test('45 actual pipeline inputs equal current profile-specific shared manifest generation', async () => {
  const { ray, manifest } = await loadRayTransport('glass');
  const catalog = JSON.parse(read('profiles.json'));
  assert.equal(catalog.schemaVersion, 1);
  assert.deepEqual(catalog.profiles.map(p => p.id), profiles.slice(1));
  for (const profile of profiles) {
    const params = profile === 'full' ? { maxSpheres: 32 } : catalog.profiles.find(p => p.id === profile).params;
    assert.equal(params.maxSpheres, 32);
    for (const [pass, entry] of Object.entries(passes)) {
      const source = manifest.buildRayPassWGSL(ray, pass, { ...params });
      for (const backend of ['vulkan', 'fxc', 'dxc']) {
        assert.equal(read(`${backend}/${profile}-${pass}.wgsl`).toString(), source);
      }
      assert.equal((source.match(/@compute/g) || []).length, 1);
      assert.ok(source.includes(`fn ${entry}(`));
    }
  }
});

test('Vulkan/FXC/DXC reports cover 15 unique pipelines without fallback or image acceptance', () => {
  for (const backend of ['vulkan', 'fxc', 'dxc']) {
    const report = JSON.parse(read(`${backend}/report.json`));
    assert.equal(report.backend, backend === 'vulkan' ? 'Vulkan' : 'Dx12');
    if (backend === 'vulkan') assert.equal(report.compiler, null);
    if (backend === 'fxc') assert.equal(report.compiler, 'FXC (explicit WGPU_DX12_COMPILER)');
    if (backend === 'dxc') {
      assert.match(report.compiler, /^DXC \(/);
      assert.match(report.compiler, /dxcompiler\.dll/); assert.match(report.compiler, /dxil\.dll/);
      assert.doesNotMatch(report.compiler, /fallback|FXC/);
    }
    assert.equal(report.legacy_fallback, false); assert.equal(report.images_executed, false);
    assert.equal(report.ordinary_accepted, false); assert.equal(report.passed, true);
    assert.deepEqual(report.validation_errors, []); assert.equal(report.pipeline_count, 15);
    assert.equal(report.records.length, 15);
    const actual = report.records.map(row => {
      assert.equal(row.entry, passes[row.pass]);
      assert.equal(row.source, `${row.profile}-${row.pass}.wgsl`);
      assert.ok(Number.isFinite(row.milliseconds) && row.milliseconds >= 0);
      return `${row.profile}/${row.pass}`;
    });
    assert.deepEqual(actual.toSorted(), profiles.flatMap(p => Object.keys(passes).map(pass => `${p}/${pass}`)).toSorted());
    assert.match(report.scope, /no dispatch, image quality or FPS acceptance/);
    assert.equal(read(`${backend}/stderr.log`).length, 0);
    assert.match(read(`${backend}/stdout.log`).toString(), /test result: ok\. 1 passed; 0 failed/);
  }
  // Report labels come from the actual instance setup, not from a substituted
  // legacy path. This remains retained compiler evidence, not re-execution.
  const harness = read('sources/native_src_gfx_dof_auxiliary_gpu_tests.rs.txt').toString();
  assert.match(harness, /configure_descriptor\(/);
  assert.match(harness, /Instance::new\(&setup.descriptor\)/);
  assert.match(harness, /"compiler": setup.compiler_note, "legacy_fallback": setup.legacy_fallback/);
});

test('pre-fix FXC failure used the identical one-entry Full source, not a different shader', () => {
  const before = read('before/full-outputRadiance.wgsl');
  assert.equal(sha(before), 'c03ae029afeca9095897e084e9afa58f9fbdca89650f49d26b30fbd7531556d1');
  for (const backend of ['vulkan', 'fxc', 'dxc']) assert.deepEqual(before, read(`${backend}/full-outputRadiance.wgsl`));
  assert.equal((before.toString().match(/@compute/g) || []).length, 1);
  const error = read('before/stderr.log').toString();
  assert.match(error, /full\/outputRadiance/); assert.match(error, /FXC D3DCompile error/);
  assert.match(error, /redefinition of 'NagaRWDimensions2D'/);
  assert.match(read('before/stdout.log').toString(), /FAILED\. 0 passed; 1 failed/);
});

test('DX12 post regression retains prior raw packets and exact Defocused identity', () => {
  const report = JSON.parse(read('post/report.json'));
  assert.equal(report.backend, 'Dx12'); assert.equal(report.passed, true);
  assert.equal(report.ordinary_accepted, false); assert.deepEqual(report.validation_errors, []);
  assert.equal(report.constant_pixels, 780); assert.equal(report.width, 33); assert.equal(report.height, 19);
  const files = ['input-color.bin', 'input-focus.bin', 'sharp-post.bin', 'defocused-post.bin',
    'sharp-uniform.bin', 'defocused-uniform.bin', 'post.wgsl', 'report.json'];
  for (const file of files) {
    const previous = readFileSync(new URL(`docs/evidence/native-post-optics-20261107/dx12/${file}`, root));
    assert.deepEqual(read('post/' + file), previous, file);
  }
  const input = read('post/input-color.bin'), sharp = read('post/sharp-post.bin'), defocused = read('post/defocused-post.bin');
  assert.equal(input.length, 33 * 19 * 8); assert.equal(sharp.length, input.length);
  assert.deepEqual(defocused, input);
  let changed = 0;
  for (let i = 0; i < input.length; i += 2) if (sharp.readUInt16LE(i) !== input.readUInt16LE(i)) changed++;
  assert.equal(changed, 931); assert.deepEqual(report.changed_components, [changed, 0]);
  const a = read('post/sharp-uniform.bin'), b = read('post/defocused-uniform.bin');
  assert.equal(a.length, 208); assert.equal(b.length, 208);
  assert.equal(report.post_dof_word, 10); assert.equal(a.readFloatLE(40), 3); assert.equal(b.readFloatLE(40), 0);
  for (let word = 0; word < 52; word++) if (word !== 10) assert.equal(a.readUInt32LE(word * 4), b.readUInt32LE(word * 4));
  assert.match(report.scope, /not full DOF, game image or FPS acceptance/);
});
