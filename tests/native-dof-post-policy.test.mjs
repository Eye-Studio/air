import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { hasRenderTickSourceRevision, restorePreRenderTickSource } from './helpers/render-tick-source-revision.mjs';
import {restoreHistoricalOpticsSafety} from './helpers/optics-safety-source-revision.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const scope = { window: {} };
for (const file of ['wgsl-module-selector', 'ray-finish-entry', 'post'])
  vm.runInNewContext(read(`shaders/webgpu/${file}.js`), scope);
const selector = scope.window.EngineWgslModuleSelector;
const dof = scope.window.EngineShaderChunks.webgpuRay.createRayFinishDofWGSL();
const post = scope.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float');

test('historical native Vulkan/DX12 packets prove bypass with exact pre-tick host reconstruction; not whole-frame requalification', () => {
  const base = new URL('../docs/evidence/native-post-optics-20261107/', import.meta.url);
  const index = JSON.parse(readFileSync(new URL('index.json', base)));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  for (const pin of index.files) {
    const bytes = readFileSync(new URL(pin.file, base));
    assert.equal(bytes.length, pin.bytes); assert.equal(hash(bytes), pin.sha256);
  }
  for (const pin of index.sources) {
    let current = restoreHistoricalOpticsSafety(read(pin.path));
    // Historical host source only; reverse the tick before older forest/plume edits.
    if (hasRenderTickSourceRevision(pin.path)) current = restorePreRenderTickSource(pin.path, current);
    const retained = readFileSync(new URL(pin.file, base)).toString();
    const reverseBlock = (start,end,digest) => {
      assert.equal(current.split(start).length,2);
      const a=current.indexOf(start), b=current.indexOf(end,a);
      assert.ok(b>a);assert.equal(hash(current.slice(a,b)),digest,'exact later forest host block');
      const oldA=retained.indexOf(start),oldB=retained.indexOf(end,oldA);
      const old=oldA<0?'':retained.slice(oldA,oldB);
      if(oldA>=0)assert.ok(oldB>oldA);
      current=current.slice(0,a)+old+current.slice(b);
    };
    if(pin.path==='native/src/gfx/uniforms.rs'){
      for(const addition of [
        '    /// CPU topology admission only; not part of the packed uniform ABI.\n    pub orbital_geometry: bool,\n',
        '            orbital_geometry: true,\n',
        '        self.orbital_geometry = matches!(scene, ActiveScene::Planet(p) if p.ring.is_some());\n',
      ]){assert.equal(current.split(addition).length,2);current=current.replace(addition,'');}
    }
    if (pin.path === 'native/src/gfx/pro_frame.rs') {
      const condition='if profile.primary_transmission()';
      assert.equal(current.split(condition).length,3);current=current.replaceAll(condition,'if profile.capabilities().world_geometry');
      const demand='        // Actual ring/water transmission is independent of reflected radiance.\n        profile.primary_transmission() || self.encode_specular(caps.primary_water)';
      assert.equal(current.split(demand).length,2);
      current=current.replace(demand,'        // World profiles also own primary Glass, independent of reflections.\n        caps.world_geometry || self.encode_specular(caps.primary_water)');
      for(const addition of ['        assert!(!off.needs_reflection_pipelines(ShaderProfile::Forest));\n',
        '        assert!(gi.needs_reflection_pipelines(ShaderProfile::Forest));\n']){
        assert.equal(current.split(addition).length,2);current=current.replace(addition,'');
      }
      reverseBlock('    #[test]\n    fn forest_reflection_progress','    #[test]\n    fn packed_boundaries','4e5e93a53c3ee885d9b14dd2d13e9d949df8ef339cd19d35f1aa2f40fc1bb670');
      const forestTest='#[cfg(all(test, feature = "native-jolt"))]\n#[path = "forest_capture_gpu_tests.rs"]\nmod forest_capture_gpu_tests;\n';
      assert.equal(current.split(forestTest).length,2);current=current.replace(forestTest,'');
      const wrapper='        self.encode_scene_fog_profiled(device,encoder,view,targets,options,character,rigid,None,profile)\n    }\n    pub fn encode_scene_fog_profiled(\n        &self,\n        device: &wgpu::Device,\n        encoder: &mut wgpu::CommandEncoder,\n        view: &ProTraceView,\n        targets: &mut ProFrameTargets,\n        options: FrameOptions,\n        character: Option<CharacterComposition<\'_>>,\n        rigid: Option<RigidComposition<\'_>>,\n        fog: Option<(&mut super::local_fog::LocalFog, &[f32;32])>,\n        profile: Option<&super::frame_profile::FrameProfile>,\n    ) -> Result<(), String> {\n';
      const compose='        if let Some((fog,frame))=fog {\n            fog.encode(device,encoder,&targets._fx,&targets.primary.textures()[0],frame)?;\n        }\n';
      for(const addition of [wrapper,compose]){assert.equal(current.split(addition).length,2);current=current.replace(addition,'');}
    }
    if (pin.path === 'native/src/gfx/renderer.rs') {
      reverseBlock('        let rigid_frame =','        let plume_frame=','65be509f5ed2e646ce32219276f88910e211b095b76d0ad54cd73bba4990c12f');
      reverseBlock('        let fog_frame =','        let output =','ec0a1ec2dbd6a7b9516fcb8339b63efbe6a9b31ea349f82b92d22fc609eea4fc');
      for(const [after,before] of [
        ['    fog: Option<super::local_fog::LocalFog>,\n',''],['            fog: None,\n',''],
        ['                    self.fog = ready.fog;\n',''],['            self.fog = None;\n',''],
        ['            } else if scene.kind() == crate::scene::GameSceneKind::Forest {\n                SceneActors::Forest\n',''],
        ['graph.encode_scene_fog_profiled(','graph.encode_scene_profiled('],
        ['                    self.fog.as_mut().zip(fog_frame.as_ref()),\n',''],
      ]){assert.equal(current.split(after).length,2);current=current.replace(after,before);}
      // The retained optical capture predates separate plume ownership.
      // Reverse only the exact later host edits; all old bytes still authenticate.
      for (const [after, before] of [
        ['    plume: Option<super::rocket_plume::PlumePass>,\n', ''],
        ['            plume: None,\n', ''],
        ['                    self.plume = ready.plume;\n', ''],
        ['            self.plume = None;\n', ''],
        ['let plume_frame=self.plume.as_ref().zip(rocket).zip(rigid_frame.as_ref())', 'let plume_frame=self.rigid.as_ref().zip(rocket).zip(rigid_frame.as_ref())'],
        ['.map(|((_,pose),frame)|super::native_rigid::NativeRigid::prepare_plume(pose,camera,scene,frame))', '.map(|((rigid,pose),frame)|rigid.prepare_plume(pose,camera,scene,frame))'],
        ['plume:self.plume.as_ref().zip(plume_frame.as_ref()),', 'plume:plume_frame.as_ref().map(|frame|(&asset.plume,frame)),'],
      ]) {
        assert.equal(current.split(after).length, 2, 'one exact plume ownership edit');
        current = current.replace(after, before);
      }
    }
    const source = Buffer.from(current);
    assert.equal(hash(source), pin.sha256);
    assert.deepEqual(source, readFileSync(new URL(pin.file, base)));
  }
  for (const [id, backend] of [['vulkan', 'Vulkan'], ['dx12', 'Dx12']]) {
    const bytes = name => readFileSync(new URL(id + '/' + name, base));
    const report = JSON.parse(bytes('report.json'));
    assert.equal(report.passed, true); assert.equal(report.backend, backend);
    assert.deepEqual(report.validation_errors, []); assert.equal(report.ordinary_accepted, false);
    assert.equal(bytes('post.wgsl').toString(), restoreHistoricalOpticsSafety(post));
    const input = bytes('input-color.bin'), sharp = bytes('sharp-post.bin'), resolved = bytes('defocused-post.bin');
    assert.equal(input.length, 33 * 19 * 8); assert.equal(sharp.length, input.length);
    assert.deepEqual(resolved, input);
    let changed = 0;
    for (let i = 0; i < input.length; i += 2) changed += Number(input.readUInt16LE(i) !== sharp.readUInt16LE(i));
    assert.ok(changed > 0); assert.deepEqual(report.changed_components, [changed, 0]);
    const a = bytes('sharp-uniform.bin'), b = bytes('defocused-uniform.bin');
    assert.equal(a.length, b.length); assert.equal(a.readFloatLE(report.post_dof_word * 4), 3);
    assert.equal(b.readFloatLE(report.post_dof_word * 4), 0);
    for (let i = 0; i < a.length; i++) if (i < report.post_dof_word * 4 || i >= report.post_dof_word * 4 + 4) assert.equal(a[i], b[i]);
  }
});
const fn = (source, name) => selector.functionRange(source, name).text;

test('native OutputDof already gathers a full Smooth aperture and publishes the nonzero CoC', () => {
  const gather = fn(dof, 'proScreenDofColor'), entry = fn(dof, 'outputDofMain');
  assert.match(gather, /if \(u.flags1.w > 2\.5\)/);
  assert.match(gather, /i < 16/);
  assert.match(gather, /sqrt\(\(fi \+ 0\.5\) \/ 16\.0\) \* centerCoc/);
  assert.match(gather, /proGatherSample\(pixel,/);
  assert.match(entry, /let sceneCol = proScreenDofColor\(/);
  assert.match(entry, /finishOptics\(sceneCol,/);
  assert.match(entry, /focusRadiusPx = focusRadiusPx \+ proCocPixels\(focusDepth, pixel\)/);
  assert.match(entry, /proStoreFocus\(pixel, hit, focusRadiusPx\)/);
});

test('post Smooth is a separate 16-tap denoising filter, not a complementary half-aperture', () => {
  const main = fn(post, 'postMain');
  const condition = /if \((post.coveragePhase < 1\.5 && post.dofMode > 2\.5 && centerCoc > 0\.1)\)/.exec(main);
  assert.ok(condition);
  const enabled = new Function('post', 'centerCoc', `return ${condition[1]};`);
  for (const mode of [0, 1, 2, 3]) assert.equal(enabled({ coveragePhase: 0, dofMode: mode }, 8), mode === 3);
  assert.equal(enabled({ coveragePhase: 0, dofMode: 3 }, 0), false);
  assert.equal(enabled({ coveragePhase: 2, dofMode: 3 }, 8), false);
  assert.match(main, /let denoiseRadius = clamp\(centerCoc \* 0\.08 \+ 0\.75, 0\.75, 2\.25\)/);
  assert.match(main, /let sampleWeight = max\(depthWeight \* cocWeight \* spatialWeight, 0\.0\)/);
  assert.match(main, /filtered = filtered \+ loadClamped\(sampleP\).rgb \* sampleWeight/);
  assert.match(main, /color = mix\(color, filtered \/ max\(weight, 0\.001\), 0\.22\)/);
});

// Balanced source ranges are contract checks, not execution of Rust code.
function block(source, marker) {
  const masked = selector.maskStageComments(source), start = masked.indexOf(marker);
  assert.ok(start >= 0, marker);
  const open = masked.indexOf('{', start); assert.ok(open >= 0);
  let depth = 1, end = open + 1;
  for (; depth && end < masked.length; end++) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
  }
  assert.equal(depth, 0);
  return source.slice(start, end);
}

test('mandatory Sharp/Defocused packing changes only the post DOF mode policy', () => {
  const source = read('native/src/gfx/uniforms.rs');
  assert.match(source, /pub enum PostDofInput\s*\{\s*Sharp,\s*Defocused,\s*\}/);
  const pack = block(source, 'pub fn write_post_uniforms(');
  assert.match(pack, /reset_motion_blur: bool,\s*dof_input: PostDofInput,\s*\)/);
  const assignment = /post\[abi::DOF_MODE\] = match dof_input\s*\{\s*PostDofInput::Sharp => (frame.dof_mode),\s*PostDofInput::Defocused => (0\.0),\s*\};/.exec(pack);
  assert.ok(assignment);
  assert.equal((pack.match(/post\[abi::DOF_MODE\]\s*=/g) || []).length, 1);
  const sharp = new Function('frame', `return ${assignment[1]};`);
  const defocused = new Function('frame', `return ${assignment[2]};`);
  for (const mode of [0, 1, 2, 3]) {
    assert.equal(sharp({ dof_mode: mode }), mode);
    assert.equal(defocused({ dof_mode: mode }), 0);
  }
  const remaining = pack.replace('dof_input: PostDofInput,', '').replace(assignment[0], '');
  assert.doesNotMatch(selector.maskStageComments(remaining), /\bdof_input\b/);
  assert.match(pack, /post\[abi::FRAME_ALPHA\] = frame.frame_alpha/);
  assert.match(pack, /post\[abi::RESET_ACCUM\] = if reset_motion_blur/);
  assert.match(pack, /post\[abi::MOTION_BLUR_STRENGTH\] = frame.motion_blur_amount/);
});

test('the graph exposes and uses the same demand-plus-ready predicate at final output', () => {
  const source = read('native/src/gfx/pro_frame.rs');
  const predicate = block(source, 'pub fn uses_dof_output(');
  assert.match(predicate, /options: FrameOptions\) -> bool\s*\{\s*options.dof && self.dof.is_some\(\)\s*\}/);
  const final = block(source, 'if self.uses_dof_output(options)');
  assert.match(final, /self.dof.as_ref\(\).unwrap\(\).encode\(/);
  assert.match(final, /targets.dof.as_ref\(\).ok_or\("DOF bindings missing"\)\?/);
  assert.match(source.slice(source.indexOf(final) + final.length), /^ else \{\s*self.output.encode\(encoder, view, &targets.output\)\?;/);
  const options = block(source, 'pub fn from_frame(');
  assert.match(options, /dof: f.dof_mode > 0\.5 && f.aperture > 0\.0001/);
  const expression = predicate.slice(predicate.indexOf('{') + 1, predicate.lastIndexOf('}')).trim()
    .replace('self.dof.is_some()', 'ready');
  const actualPredicate = new Function('options', 'ready', `return ${expression};`);
  const demandExpression = /dof: ([^,]+),/.exec(options)[1];
  const actualDemand = new Function('f', `return ${demandExpression};`);
  for (const mode of [0, 1, 2, 3]) for (const aperture of [0, .0001, .06]) for (const ready of [false, true]) {
    const demand = actualDemand({ dof_mode: mode, aperture });
    assert.equal(actualPredicate({ dof: demand }, ready), ready && mode > .5 && aperture > .0001);
  }
});

test('renderer packs the snapshotted graph policy only after successful frame encoding', () => {
  const source = read('native/src/gfx/renderer.rs');
  assert.match(source, /use crate::gfx::uniforms::\{[^}]*PostDofInput/);
  const snapshot = source.indexOf('let options = FrameOptions::from_frame(&self.frame_state);');
  const policy = source.indexOf('let post_dof_input = if graph.uses_dof_output(options)', snapshot);
  assert.ok(snapshot >= 0 && policy > snapshot);
  assert.match(block(source, 'let post_dof_input = if graph.uses_dof_output(options)'), /PostDofInput::Defocused/);
  assert.match(source.slice(policy), /PostDofInput::Defocused\s*\} else \{\s*PostDofInput::Sharp/);
  const encode = source.indexOf('let encode_result =', policy);
  const call = source.indexOf('graph.encode_scene_fog_profiled(', encode);
  const failed = source.indexOf('if let Err(error) = encode_result', call);
  const pack = source.indexOf('write_post_uniforms(', failed);
  const upload = source.indexOf('&self.post_uniform_buffer,', pack);
  assert.ok(policy < encode && encode < call && call < failed && failed < pack && pack < upload);
  assert.match(source.slice(call, failed), /self.graph_targets.as_mut\(\).unwrap\(\),\s*options,/);
  const failure = block(source, 'if let Err(error) = encode_result');
  assert.match(failure, /return Err\(wgpu::SurfaceError::Other\)/);
  assert.doesNotMatch(failure, /write_post_uniforms|queue.write_buffer/);
  assert.match(source.slice(pack, upload), /reset_motion,\s*post_dof_input,\s*\);/);
});
