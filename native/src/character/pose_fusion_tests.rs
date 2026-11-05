//! Full-mesh parity and opt-in CPU measurements; no GPU or sampled-vertex oracle.
use super::{Character, ClipSample, Pose};
use std::{hint::black_box, path::PathBuf, time::Instant};

#[derive(serde::Deserialize)]
struct ReferencePose {
    name: String,
    seconds: f64,
}

fn directory() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5")
}

fn load() -> Character {
    Character::load(&directory()).expect("load actual baked-v5 character")
}

fn sample(name: &str, seconds: f64, weight: f64, looping: bool) -> ClipSample {
    ClipSample {
        name: name.into(),
        seconds,
        weight,
        looping,
    }
}

fn cases(character: &Character) -> Vec<Vec<ClipSample>> {
    let references: Vec<ReferencePose> =
        serde_json::from_slice(&std::fs::read(directory().join("reference-poses.json")).unwrap())
            .unwrap();
    assert_eq!(references.len(), 18, "actual reference pose coverage");
    let mut cases: Vec<_> = references
        .into_iter()
        .map(|r| vec![sample(&r.name, r.seconds, 1.0, true)])
        .collect();
    let mut names: Vec<_> = character.asset.animations.keys().collect();
    names.sort();
    assert!(names.len() >= 2);
    for (i, name) in names.iter().enumerate() {
        let duration = f64::from(character.asset.animations[*name].duration);
        for seconds in [-0.125, 0.0, duration * 0.371, duration, duration * 2.25] {
            for looping in [false, true] {
                cases.push(vec![sample(name, seconds, 1.0, looping)]);
            }
        }
        let other = names[(i + 1) % names.len()];
        let other_duration = f64::from(character.asset.animations[other].duration);
        for (a, b) in [(0.0, 1.0), (0.25, 0.75), (0.2, 0.3), (1.25, 0.75)] {
            cases.push(vec![
                sample(name, duration * 1.137, a, true),
                sample(other, other_duration * 0.613, b, false),
            ]);
        }
    }
    cases.push(Vec::new());
    cases
}

fn assert_bits(expected: &[[f32; 3]], actual: &[[f32; 3]], label: &str) {
    assert_eq!(expected.len(), actual.len(), "{label} length");
    for (vertex, (expected, actual)) in expected.iter().zip(actual).enumerate() {
        for axis in 0..3 {
            assert_eq!(
                expected[axis].to_bits(),
                actual[axis].to_bits(),
                "{label}: vertex {vertex}, axis {axis}, expected {}, actual {}",
                expected[axis],
                actual[axis]
            );
        }
    }
}

fn check_cases(character: &Character, cases: &[Vec<ClipSample>]) {
    let count = character.positions.len() / 3;
    assert!(count > 0);
    assert_eq!(character.normals.len(), count * 3);
    let mut pose = Pose::new(character);
    let mut reference_positions = Vec::new();
    let mut reference_normals = Vec::new();
    let mut positions = vec![[f32::NAN; 3]; count + 7];
    let mut normals = vec![[f32::NAN; 3]; count + 11];
    let pointers = (positions.as_ptr(), normals.as_ptr());
    let capacities = (positions.capacity(), normals.capacity());
    for (case, samples) in cases.iter().enumerate() {
        pose.sample_blended(character, samples).unwrap();
        pose.positions(character, &mut reference_positions);
        pose.normals(character, &mut reference_normals);
        // Exercise shrinking, growing within capacity, and overwriting stale data.
        match case % 3 {
            0 => {
                positions.resize(count + 7, [f32::NAN; 3]);
                normals.resize(count + 11, [f32::NAN; 3]);
            }
            1 => {
                positions.clear();
                normals.truncate(count / 2);
            }
            _ => {
                positions.fill([f32::NAN; 3]);
                normals.fill([f32::NAN; 3]);
            }
        }
        pose.positions_and_normals(character, &mut positions, &mut normals);
        assert_eq!(positions.len(), count);
        assert_eq!(normals.len(), count);
        let label = format!("case {case} {samples:?}");
        assert_bits(
            &reference_positions,
            &positions,
            &format!("{label} positions"),
        );
        assert_bits(&reference_normals, &normals, &format!("{label} normals"));
        assert_eq!(pointers, (positions.as_ptr(), normals.as_ptr()));
        assert_eq!(capacities, (positions.capacity(), normals.capacity()));
    }
    let mut fresh_positions = Vec::new();
    let mut fresh_normals = Vec::new();
    pose.positions_and_normals(character, &mut fresh_positions, &mut fresh_normals);
    assert_bits(&reference_positions, &fresh_positions, "fresh positions");
    assert_bits(&reference_normals, &fresh_normals, "fresh normals");
}

#[test]
fn fused_full_mesh_is_bit_identical_for_actual_18_and_blended_time_samples() {
    let character = load();
    check_cases(&character, &cases(&character));
}

#[test]
fn fused_full_mesh_preserves_zero_weights_and_zero_normals() {
    let mut character = load();
    let cases = cases(&character);
    let count = character.positions.len() / 3;
    assert!(count >= 4);
    for vertex in 0..count {
        match vertex % 4 {
            0 => {
                character.skin_weights[vertex * 4..vertex * 4 + 4].fill(0.0);
                // Zero-weight influences must be skipped before indexing bones.
                character.skin_indices[vertex * 4..vertex * 4 + 4].fill(f32::MAX);
            }
            1 => character.normals[vertex * 3..vertex * 3 + 3].fill(0.0),
            2 => {
                character.skin_weights[vertex * 4..vertex * 4 + 4]
                    .copy_from_slice(&[1.0, 0.0, -0.0, 0.0]);
                character.skin_indices[vertex * 4 + 1..vertex * 4 + 4].fill(f32::MAX);
            }
            _ => {}
        }
    }
    check_cases(&character, &cases);
}

fn window(
    character: &Character,
    poses: &[Pose],
    start: usize,
    invocations: usize,
    fused: bool,
    positions: &mut Vec<[f32; 3]>,
    normals: &mut Vec<[f32; 3]>,
) -> f64 {
    let clock = Instant::now();
    for i in 0..invocations {
        let pose = black_box(&poses[(start + i) % poses.len()]);
        let character = black_box(character);
        if fused {
            pose.positions_and_normals(character, positions, normals);
        } else {
            pose.positions(character, positions);
            pose.normals(character, normals);
        }
        black_box(positions.as_slice());
        black_box(normals.as_slice());
    }
    clock.elapsed().as_secs_f64() * 1e9
}

fn median(values: &[f64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let middle = sorted.len() / 2;
    if sorted.len() % 2 == 0 {
        (sorted[middle - 1] + sorted[middle]) * 0.5
    } else {
        sorted[middle]
    }
}

fn p95(values: &[f64]) -> f64 {
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    sorted[(sorted.len() * 95).div_ceil(100) - 1]
}

// From the repository root:
// cargo test --release --offline --manifest-path native/Cargo.toml
//   benchmark_fused_full_actual_mesh -- --ignored --nocapture --test-threads=1
#[test]
#[ignore = "opt-in full actual mesh CPU benchmark; no performance assertion"]
fn benchmark_fused_full_actual_mesh() {
    const WINDOWS: usize = 24;
    const INVOCATIONS: usize = 10;
    const WARMUP_PAIRS: usize = 4;
    let character = load();
    let all_cases = cases(&character);
    // All actual18 reference poses plus six deterministic blended samples.
    let mut selected: Vec<_> = all_cases.iter().take(18).cloned().collect();
    selected.extend(all_cases.iter().filter(|s| s.len() == 2).take(6).cloned());
    assert_eq!(selected.len(), 24);
    let poses: Vec<_> = selected
        .iter()
        .map(|samples| {
            let mut pose = Pose::new(&character);
            pose.sample_blended(&character, samples).unwrap();
            pose
        })
        .collect();
    let count = character.positions.len() / 3;
    let mut positions = vec![[0.0; 3]; count];
    let mut normals = vec![[0.0; 3]; count];
    for pair in 0..WARMUP_PAIRS {
        for fused in [pair % 2 != 0, pair % 2 == 0] {
            black_box(window(
                &character,
                &poses,
                pair * INVOCATIONS,
                INVOCATIONS,
                fused,
                &mut positions,
                &mut normals,
            ));
        }
    }
    let mut reference_ns = Vec::with_capacity(WINDOWS);
    let mut fused_ns = Vec::with_capacity(WINDOWS);
    for pair in 0..WINDOWS {
        for fused in [pair % 2 != 0, pair % 2 == 0] {
            let elapsed = window(
                &character,
                &poses,
                pair * INVOCATIONS,
                INVOCATIONS,
                fused,
                &mut positions,
                &mut normals,
            );
            if fused {
                fused_ns.push(elapsed);
            } else {
                reference_ns.push(elapsed);
            }
        }
    }
    let ratios: Vec<_> = fused_ns
        .iter()
        .zip(&reference_ns)
        .map(|(f, r)| f / r)
        .collect();
    let samples: Vec<_> = selected
        .iter()
        .map(|case| {
            case.iter().map(|s| serde_json::json!({
            "name": s.name, "seconds": s.seconds, "weight": s.weight, "looping": s.looping
        })).collect::<Vec<_>>()
        })
        .collect();
    println!(
        "{}",
        serde_json::json!({
            "benchmark": "pose_positions_and_normals_full_actual_mesh",
            "arch": std::env::consts::ARCH,
            "os": std::env::consts::OS,
            "debug_assertions": cfg!(debug_assertions),
            "vertices": count,
            "poses": samples,
            "paired_windows": WINDOWS,
            "invocations_per_window": INVOCATIONS,
            "warmup_pairs": WARMUP_PAIRS,
            "timing_unit": "ns_per_10_invocation_window",
            "order": "even_reference_first_odd_fused_first",
            "pose_index": "(window * 10 + invocation) % 24",
            "reference_ns": reference_ns,
            "fused_ns": fused_ns,
            "reference_median_ns": median(&reference_ns),
            "reference_p95_ns": p95(&reference_ns),
            "fused_median_ns": median(&fused_ns),
            "fused_p95_ns": p95(&fused_ns),
            "paired_fused_over_reference": ratios,
            "paired_ratio_median": median(&ratios),
            "paired_ratio_p95": p95(&ratios),
            "median_fused_over_reference": median(&fused_ns) / median(&reference_ns),
            "p95_fused_over_reference": p95(&fused_ns) / p95(&reference_ns)
        })
    );
}
