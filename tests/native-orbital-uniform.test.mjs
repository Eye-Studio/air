import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const R = 6_371_000;

function browserOrbitalSlots(cam, center) {
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(join(root, 'rhi/webgpu-uniforms.js'), 'utf8'), ctx);
  const xyz = values => ({ x: values[0], y: values[1], z: values[2] });
  const color = { r: 1, g: 1, b: 1 };
  const data = new Float32Array(124);
  ctx.window.EngineWebGPUUniforms.writeWebGPUUniforms({
    device: { queue: { writeBuffer() {} } }, buffer: {},
    uniformData: data, terrainTileUniform: [0, 0, 0, 0],
    frame: { gravityBodyRadius: R, lightColor: color, playerLightPos: xyz([0, 0, 0]),
      playerLightColor: color, sunDir: xyz([0, 1, 0]), atmosphereColor: color },
    view: { camPos: xyz(cam), bodyCenter: xyz(center) },
    viewCameraBasis: () => ({ forward: xyz([0, 0, 1]), right: xyz([1, 0, 0]), up: xyz([0, 1, 0]) }),
  });
  return Array.from(data.slice(100, 107));
}

function sharedFrameUniformBytes() {
  const header = readFileSync(join(root, 'shaders/webgpu/ray-header.js'), 'utf8');
  const block = header.match(/struct FrameUniforms \{([\s\S]*?)\n\};/);
  assert.ok(block, 'FrameUniforms struct');
  const vec4s = [...block[1].matchAll(/\bvec4[fu]\b/g)].length;
  return vec4s * 16;
}

function rustConstantBytes() {
  const src = readFileSync(join(root, 'native/src/constants.rs'), 'utf8');
  const m = src.match(/UNIFORM_BUFFER_SIZE:\s*usize\s*=\s*(\d+)\s*\*\s*(\d+)/);
  assert.ok(m, 'UNIFORM_BUFFER_SIZE');
  return Number(m[1]) * Number(m[2]);
}

test('shared WGSL FrameUniforms size matches native 496-byte constant', () => {
  assert.equal(sharedFrameUniformBytes(), 496);
  assert.equal(rustConstantBytes(), 496);
  assert.equal(sharedFrameUniformBytes(), rustConstantBytes());
});

const rustcProbe = spawnSync('rustc', ['--version'], { encoding: 'utf8' });
const hasRustc = !rustcProbe.error && rustcProbe.status === 0;

test('rustc write_uniforms orbital precision harness', { skip: hasRustc ? false : 'rustc unavailable' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'native-orbital-uniform-'));
  const stubPath = join(dir, 'wgpu_stub.rs');
  const stubLib = join(dir, 'libwgpu.rlib');
  const mainPath = join(dir, 'harness.rs');
  const outPath = join(dir, process.platform === 'win32' ? 'harness.exe' : 'harness');
  const constants = join(root, 'native/src/constants.rs').replace(/\\/g, '/');
  const math = join(root, 'native/src/math.rs').replace(/\\/g, '/');
  const uniforms = join(root, 'native/src/gfx/uniforms.rs').replace(/\\/g, '/');
  const major = R + 200000;
  const cases = [
    { cam: [major + 0.03, -R, 0], center: [0, -R, 0] },
    { cam: [1e12 + major + 0.03, -R, 0], center: [1e12, -R, 0] },
    { cam: [0, -R, -major], center: [0, -R, 0] },
    { cam: [major, -R, -1e-12], center: [0, -R, 0] },
    { cam: [-major * 0.8, -R + 0.07, major * 0.6], center: [0, -R, 0] },
  ];
  const rustArray = values => '[' + values.map(value => Number(value).toExponential(17)).join(', ') + ']';
  const browserCases = cases.map(({ cam, center }) => {
    const expected = browserOrbitalSlots(cam, center);
    return `let p = compute_orbital_precision_frame(${rustArray(cam)}, ${rustArray(center)}, BODY_RADIUS).unwrap();
let actual = [p.radial_x, p.radial_z, p.rho_residual, p.body_y, p.arc_phase, p.iterations, p.ribs];
let expected: [f32; 7] = ${rustArray(expected)};
for i in 0..7 { assert!((actual[i] - expected[i]).abs() <= 1e-6, "browser slot {}: {} vs {}", i + 100, actual[i], expected[i]); }`;
  }).join('\n');

  writeFileSync(
    stubPath,
    `#![crate_type = "rlib"]
#![crate_name = "wgpu"]
#[derive(Clone, Copy)]
pub enum TextureFormat { Rgba8Unorm, Rgba16Float }
`,
  );

  writeFileSync(
    mainPath,
    `#[path = "${constants}"]
mod constants;
#[path = "${math}"]
mod math;
#[path = "${uniforms}"]
mod uniforms;

use constants::{BODY_RADIUS, UNIFORM_BUFFER_SIZE};
use uniforms::{
  compute_orbital_precision_frame, native_precision_uniforms, write_uniforms, FrameState, ViewState,
};

fn approx(a: f32, b: f64, eps: f64) {
  let d = (a as f64 - b).abs();
  if d > eps { panic!("approx {a} vs {b} delta {d} > {eps}"); }
}

fn main() {
  assert_eq!(UNIFORM_BUFFER_SIZE, 496);
  assert_eq!(UNIFORM_BUFFER_SIZE / 4, 124);
  ${browserCases}

  let major = BODY_RADIUS + 200_000.0;
  let body = [0.0, -BODY_RADIUS, 0.0];
  let cam = [major + 0.03, -BODY_RADIUS, 0.0];
  let p = compute_orbital_precision_frame(cam, body, BODY_RADIUS).expect("earth");
  approx(p.rho_residual, 0.03, 1e-4);
  approx(p.radial_x, 1.0, 1e-6);
  approx(p.radial_z, 0.0, 1e-6);
  approx(p.body_y, 0.0, 1e-6);

  let shift = 1e12;
  let body_t = [shift, -BODY_RADIUS, 0.0];
  let cam_t = [shift + major + 0.03, -BODY_RADIUS, 0.0];
  let pt = compute_orbital_precision_frame(cam_t, body_t, BODY_RADIUS).expect("translated");
  approx(pt.rho_residual, 0.03, 1e-3);

  let cam_neg = [0.0, -BODY_RADIUS, -major];
  let pn = compute_orbital_precision_frame(cam_neg, body, BODY_RADIUS).expect("neg-arc");
  assert!(pn.arc_phase >= 0.0 && pn.arc_phase < 100.0, "arc {}", pn.arc_phase);

  assert!(compute_orbital_precision_frame([f64::NAN, 0.0, 0.0], body, BODY_RADIUS).is_err());
  assert!(compute_orbital_precision_frame([f64::INFINITY, 0.0, 0.0], body, BODY_RADIUS).is_err());
  assert!(compute_orbital_precision_frame([f64::MAX, 0.0, 0.0], [-f64::MAX, 0.0, 0.0], BODY_RADIUS).is_err());
  assert!(compute_orbital_precision_frame([1e100, 0.0, 0.0], [0.0; 3], BODY_RADIUS).is_err());

  let lab = native_precision_uniforms([1.0, 2.0, 3.0], [0.0, 0.0, 0.0], 0.0).expect("lab");
  assert_eq!(lab.coverage_sample_index, 0.0);
  assert_eq!(lab.prev_motion_valid, 0.0);
  assert_eq!(lab.ray_y_sign, 1.0);

  let mut data = vec![1.0f32; UNIFORM_BUFFER_SIZE / 4];
  let mut frame = FrameState::default();
  frame.gravity_body_radius = BODY_RADIUS as f32;
  let view = ViewState {
    resolution_width: 1280.0,
    resolution_height: 720.0,
    eye_offset_x: 0.0,
    cam_pos: [0.0, 0.0, 0.0],
    cam_yaw: 0.0,
    cam_pitch: 0.0,
    cam_roll: 0.0,
    body_center: [0.0, 0.0, 0.0],
    camera_height: 0.0,
    render_origin: [0.0, 0.0, 0.0],
    cam_forward: None,
    cam_right: None,
    cam_up: None,
    precision: native_precision_uniforms(cam, body, BODY_RADIUS).expect("view"),
  };
  write_uniforms(&mut data, &frame, &view);
  approx(data[100], 1.0, 1e-6);
  approx(data[101], 0.0, 1e-6);
  approx(data[102], 0.03, 1e-4);
  assert_eq!(data[105], 24.0);
  assert_eq!(data[106], 3.0);
  assert_eq!(data[107], 0.0);
  assert_eq!(data[115], 0.0);
  assert_eq!(data[119], 1.0);
  for i in [108usize, 109, 110, 111, 112, 113, 114, 116, 117, 118, 120, 121, 122, 123] {
    assert_eq!(data[i], 0.0, "tail slot {i}");
  }
  println!("ok");
}
`,
  );

  try {
    const stub = spawnSync('rustc', [stubPath, '--crate-type', 'rlib', '-o', stubLib], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(stub.status, 0, stub.stderr || stub.stdout);
    const compile = spawnSync(
      'rustc',
      [mainPath, '-O', '--extern', `wgpu=${stubLib}`, '-L', dir, '-o', outPath],
      { encoding: 'utf8', timeout: 120_000 },
    );
    assert.equal(compile.status, 0, compile.stderr || compile.stdout);
    const run = spawnSync(outPath, [], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /ok/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
