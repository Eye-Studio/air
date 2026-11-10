import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {restoreLegacyPlumeHost,restoreLegacyRocketRenderer} from './rocket-render-host-revision.mjs';
import {restorePreStellarRuntimeManifest} from './stellar-source-revision.mjs';
import {restoreSolarPacketSource} from './solar-packet-source-revision.mjs';

// Historical source authentication only, not GPU/native/whole-frame requalification.
// These normalized whole-file pairs describe ONLY the reviewed real-frame tick revision.
const revisions = {
  "shaders/webgpu/ray-shading.js": {
    "before": "898cec161c151a1226e8f865ad2faf891a4086a81977b6631f4254447d2aeeb6",
    "after": "a0eaacd943633162a334fe70fae5c5fdb02cbb62a8ca2c4396f82422d6e38d56",
    "edits": [
      {
        "before": "  function createRayShadingWGSL({ pointDiffuseSky = false, physicalIndirect = false } = {}) {\n",
        "after": "  function createRayShadingWGSL({ pointDiffuseSky = false, physicalIndirect = false, renderSampleTick = false } = {}) {\n"
      },
      {
        "before": "",
        "after": "    if (typeof renderSampleTick !== 'boolean') throw TypeError('Render sample tick must be boolean');\n"
      },
      {
        "before": "",
        "after": "    if (renderSampleTick) {\n      const tick = '  let tick = u32(max(floor(uTime() * 60.0), 0.0));';\n      if (source.split(tick).length !== 2) throw Error('Indirect sample tick site changed');\n      source = source.replace(tick, `  var tick = u32(max(floor(uTime() * 60.0), 0.0));\n  // Zero preserves external fixture/older-host time sampling. Real hosts send\n  // one exactly represented serial per real frame, shared by all its views.\n  if (u.prevCamUp.w >= 1.0) { tick = u32(u.prevCamUp.w) - 1u; }`);\n    }\n"
      }
    ]
  },
  "shaders/webgpu/ray-pass-manifest.js": {
    "before": "1f60730c0ea6a09453bad1eab4efc035b0d899c48212e5f28616079f7f53eb38",
    "after": "c4e60d0c7de05f960acbf8d7c049cc10efab713a3bedb3dbe28f7b5d6470d28f",
    "edits": [
      {
        "before": "",
        "after": "    if (params?.renderSampleTick !== undefined && typeof params.renderSampleTick !== 'boolean') {\n      throw TypeError('renderSampleTick must be boolean');\n    }\n"
      },
      {
        "before": "      shadingOptions: { pointDiffuseSky, physicalIndirect: passId === 'indirect' && params?.physicalIndirect !== false },\n",
        "after": "      shadingOptions: { pointDiffuseSky, physicalIndirect: passId === 'indirect' && params?.physicalIndirect !== false,\n        renderSampleTick: passId === 'indirect' && params?.renderSampleTick !== false },\n"
      }
    ]
  },
  "rhi/webgpu.js": {
    "before": "d709999d949bedbdb8065947b1c867fc01479467d6fbd92d0c5610f69832b3b0",
    "after": "4c810ba22a0b1aed61c429e2955a40ae9165cf32191764a4af2690617c8f099c",
    "edits": [
      {
        "before": "  const { writeWebGPUUniforms } = window.EngineWebGPUUniforms;\n",
        "after": "  const { writeWebGPUUniforms, nextStochasticSampleTick } = window.EngineWebGPUUniforms;\n"
      },
      {
        "before": "",
        "after": "    let stochasticSampleTick = 0;\n"
      },
      {
        "before": "",
        "after": "        // One serial for all real-frame views, including stereo and comparison.\n        if (!frame.skipSceneRender) stochasticSampleTick = nextStochasticSampleTick(stochasticSampleTick);\n        frame.stochasticSampleTick = stochasticSampleTick;\n"
      },
      {
        "before": "",
        "after": "          // Compare-side packet restoration must not replace the RHI serial.\n          stochasticSampleTick,\n"
      }
    ]
  },
  "rhi/webgpu-uniforms.js": {
    "before": "dd8fa665fb3dc7eaff479c233b93903f0c2e628b41e6644084abd3089e45f729",
    "after": "8fa4d2e5bb0ef0a769d58921b849a693d67ae64c94e5a7ce126539dae4cffc70",
    "edits": [
      {
        "before": "",
        "after": "  const MAX_STOCHASTIC_SAMPLE_TICK = 0xffffff;\n\n  function packStochasticSampleTick(raw) {\n    const tick = raw ?? 0;\n    if (!Number.isInteger(tick) || tick < 0 || tick > MAX_STOCHASTIC_SAMPLE_TICK) {\n      throw new RangeError('stochasticSampleTick must be an integer in 0..=16777215');\n    }\n    return tick;\n  }\n\n  function nextStochasticSampleTick(previous) {\n    const tick = packStochasticSampleTick(previous);\n    return tick < MAX_STOCHASTIC_SAMPLE_TICK ? tick + 1 : 1;\n  }\n\n"
      },
      {
        "before": "",
        "after": "    const stochasticSampleTick = packStochasticSampleTick(options.stochasticSampleTick ?? frame.stochasticSampleTick);\n"
      },
      {
        "before": "",
        "after": "    // prevCamUp.w is independent of camera history; zero retains legacy time sampling.\n    uniformData[123] = stochasticSampleTick;\n"
      },
      {
        "before": "  window.EngineWebGPUUniforms = { writeWebGPUUniforms, packCoverageSampleIndex };\n",
        "after": "  window.EngineWebGPUUniforms = { writeWebGPUUniforms, packCoverageSampleIndex,\n    packStochasticSampleTick, nextStochasticSampleTick };\n"
      }
    ]
  },
  "native/src/gfx/renderer.rs": {
    "before": "04a4e17a3dbf5724c70792570bfaeadaa22504fa9565097f9bb32ee7b4f1f4c2",
    "after": "c7804dce7c5acaec588065a76569b02f1b18783f1f2617ab8b406dc250492c2c",
    "edits": [
      {
        "before": "",
        "after": "    stochastic_sample_tick: u32,\n"
      },
      {
        "before": "",
        "after": "            stochastic_sample_tick: 0,\n"
      },
      {
        "before": "",
        "after": "            // Advance once before view capture, never on menu/preparation frames.\n            self.stochastic_sample_tick = if self.stochastic_sample_tick < 0x00ff_ffff {\n                self.stochastic_sample_tick + 1\n            } else {\n                1\n            };\n            self.frame_state.stochastic_sample_tick = self.stochastic_sample_tick;\n"
      }
    ]
  },
  "native/src/gfx/uniforms.rs": {
    "before": "7fe194db725bd53e007529826def9a246445faca2d700765712cff56c189ae93",
    "after": "e51fffa4738216d62733355b2fb2939e06f8d7a2c1cfbf283f267be43dfe6263",
    "edits": [
      {
        "before": "",
        "after": "    /// Exact f32 integer in prevCamUp.w; zero selects compatibility time sampling.\n    pub stochastic_sample_tick: u32,\n"
      },
      {
        "before": "",
        "after": "            stochastic_sample_tick: 0,\n"
      },
      {
        "before": "",
        "after": "    assert!(frame.stochastic_sample_tick <= 0x00ff_ffff);\n"
      },
      {
        "before": "                .map_or(vector(up, 0.), |p| vector(p.cam_up, 0.)),\n",
        "after": "                .map_or(vector(up, frame.stochastic_sample_tick as f32), |p| {\n                    vector(p.cam_up, frame.stochastic_sample_tick as f32)\n                }),\n"
      }
    ]
  },
  "native/src/gfx/scene_abi_tests.rs": {
    "before": "1f8fa83b266120c5cea6c310adab05f4eda7dcdd0fc4c4ff452d7cdb71b882bc",
    "after": "2dd85612b1f864da2ceaa43cc70989fde20c070be0c3e9c51e6b5c3c91d4bdc8",
    "edits": [
      {
        "before": "",
        "after": "#[test]\nfn stochastic_sample_tick_preserves_abi_and_previous_basis() {\n    use super::uniforms::PostCameraState;\n    let view = ViewState {\n        orbital_coordinates: None, ray_y_sign: -1., coverage_sample_index: 0,\n        resolution_width: 64., resolution_height: 64., eye_offset_x: 0.,\n        cam_pos: [0.; 3], cam_yaw: 0., cam_pitch: 0., cam_roll: 0.,\n        body_center: [0.; 3], camera_height: 0., render_origin: [0.; 3],\n        cam_forward: None, cam_right: None, cam_up: None,\n    };\n    let previous = PostCameraState {\n        fov: 60., ray_y_sign: -1., cam_pos: [1., 2., 3.],\n        cam_forward: [0., 0., 1.], cam_right: [1., 0., 0.], cam_up: [0., 1., 0.],\n    };\n    for has_previous in [false, true] {\n        let mut frame = FrameState { previous_camera: has_previous.then(|| previous.clone()), ..Default::default() };\n        let mut baseline = vec![0.; crate::constants::UNIFORM_BUFFER_SIZE / 4];\n        write_uniforms(&mut baseline, &frame, &view);\n        assert_eq!(baseline[123], 0.);\n        for tick in [1, 2, 0x00ff_ffff] {\n            frame.stochastic_sample_tick = tick;\n            let mut actual = baseline.clone();\n            write_uniforms(&mut actual, &frame, &view);\n            assert_eq!(actual[123], tick as f32);\n            actual[123] = 0.;\n            assert_eq!(actual, baseline);\n        }\n    }\n}\n\n"
      }
    ]
  }
};

const sha = source => createHash('sha256').update(source).digest('hex');
const normalize = source => {
  if (typeof source !== 'string') throw TypeError('Render tick source string required');
  return source.replaceAll('\r\n', '\n');
};
export const RENDER_TICK_SOURCE_PINS = Object.freeze(Object.fromEntries(
  Object.entries(revisions).map(([path, { before, after }]) => [path, Object.freeze({ before, after })])));
export const hasRenderTickSourceRevision = path => Object.hasOwn(revisions, path);

/** Restore only exact reviewed edits. Before AND after whole-file hashes are
 * mandatory; unrelated drift, partial patches and duplicated seams fail closed.
 * Already-authenticated pre-tick input is accepted for composed reversals. */
export function restorePreRenderTickSource(path, source) {
  assert.ok(hasRenderTickSourceRevision(path), `Unreviewed render tick path: ${path}`);
  source = restoreSolarPacketSource(path, normalize(source));
  if(path==='rhi/webgpu.js')source=restoreLegacyPlumeHost(source);
  if(path==='native/src/gfx/renderer.rs')source=restoreLegacyRocketRenderer(source);
  const revision = revisions[path];
  if (sha(source) === revision.before) return source;
  if(path==='shaders/webgpu/ray-pass-manifest.js'&&source.includes('createRuntimeRaySourceProvider'))
    source=restorePreStellarRuntimeManifest(source);
  assert.equal(sha(source), revision.after, `Unreviewed render tick source: ${path}`);
  for (const { before, after } of revision.edits) {
    assert.equal(source.split(after).length, 2, `Unique reviewed tick edit: ${path}`);
    source = source.replace(after, before);
  }
  assert.equal(sha(source), revision.before, `Unexpected pre-tick bytes: ${path}`);
  return source;
}

export const HISTORICAL_INDIRECT_TICK = Object.freeze({
  before: '  let tick = u32(max(floor(uTime() * 60.0), 0.0));',
  after: '  var tick = u32(max(floor(uTime() * 60.0), 0.0));\n'
    + '  // Zero preserves external fixture/older-host time sampling. Real hosts send\n'
    + '  // one exactly represented serial per real frame, shared by all its views.\n'
    + '  if (u.prevCamUp.w >= 1.0) { tick = u32(u.prevCamUp.w) - 1u; }',
});

/** Historical generated-source digest only. Callers MUST still authenticate
 * reconstructed bytes/lengths with their unchanged archive hash. */
export function restoreHistoricalIndirectTick(source) {
  source = normalize(source);
  const { before, after } = HISTORICAL_INDIRECT_TICK;
  if (!source.includes('fn pathIndirect(')) {
    assert.ok(!source.includes(after), 'Tick stanza outside pathIndirect');
    return source;
  }
  if (!source.includes(after)) {
    assert.equal(source.split(before).length, 2, 'One unchanged compatibility time tick required');
    return source;
  }
  assert.equal(source.split(after).length, 2, 'One exact generated render tick stanza required');
  assert.equal(source.split(before).length, 1, 'Mixed historical/current tick stanzas');
  return source.replace(after, before);
}
