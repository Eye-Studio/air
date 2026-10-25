//! The browser's non-warping crossFadeTo action clock and fade lifecycle.
use super::pose::ClipSample;

const FADE_SECONDS: f64 = 0.12;

struct Action {
    name: String,
    seconds: f64,
    enabled: bool,
    weight: f64,
    fade: Option<(f64, f64, bool)>,
}

pub struct Mixer {
    time: f64,
    current: usize,
    // First-activation order is also Three's property accumulation order.
    actions: Vec<Action>,
}

impl Default for Mixer {
    fn default() -> Self {
        Self {
            time: 0.0,
            current: 0,
            actions: vec![Action {
                name: "idle".into(),
                seconds: 0.0,
                enabled: true,
                weight: 1.0,
                fade: None,
            }],
        }
    }
}

impl Mixer {
    pub fn advance(&mut self, name: &str, dt: f64) {
        let dt = if dt.is_finite() { dt.max(0.0) } else { 0.0 };
        if self.actions[self.current].name != name {
            let next = match self.actions.iter().position(|a| a.name == name) {
                Some(index) => index,
                None => {
                    self.actions.push(Action {
                        name: name.into(),
                        seconds: 0.0,
                        enabled: true,
                        weight: 0.0,
                        fade: None,
                    });
                    self.actions.len() - 1
                }
            };
            // Three stores control-interpolant endpoints/results as float32.
            let start = self.time as f32 as f64;
            let end = (self.time + FADE_SECONDS) as f32 as f64;
            self.actions[self.current].fade = Some((start, end, false));
            self.actions[next].enabled = true;
            self.actions[next].fade = Some((start, end, true));
            self.current = next;
        }
        self.time += dt;
        for action in &mut self.actions {
            if !action.enabled {
                action.weight = 0.0;
                continue;
            }
            action.seconds += dt * if action.name == "running2" { 1.08 } else { 1.0 };
            action.weight = 1.0;
            if let Some((start, end, incoming)) = action.fade {
                let t = if end <= start {
                    1.0
                } else {
                    ((self.time - start) / (end - start)).clamp(0.0, 1.0)
                };
                action.weight = (if incoming { t } else { 1.0 - t }) as f32 as f64;
                if self.time > end {
                    action.fade = None;
                    if !incoming {
                        action.enabled = false;
                    }
                }
            }
        }
    }

    pub fn samples(&self) -> Vec<ClipSample> {
        self.actions
            .iter()
            .filter(|a| a.weight > 0.0)
            .map(|a| ClipSample {
                name: a.name.clone(),
                seconds: a.seconds,
                weight: a.weight,
                looping: true,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::character::{pose::Pose, Character};

    #[test]
    fn paused_and_invalid_steps_keep_animation_time() {
        let mut mixer = Mixer::default();
        mixer.advance("idle", 0.5);
        for dt in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            mixer.advance("idle", dt);
            assert_eq!(mixer.time, 0.5);
            assert_eq!(mixer.samples()[0].seconds, 0.5);
        }
    }

    #[test]
    fn animation_time_is_independent_of_frame_frequency() {
        for hz in [30, 60, 120, 240, 480, 1000] {
            let mut mixer = Mixer::default();
            for _ in 0..hz {
                mixer.advance("idle", 1.0 / hz as f64);
            }
            assert!((mixer.samples()[0].seconds - 1.0).abs() < 1e-12);
        }
    }

    #[derive(serde::Deserialize)]
    struct Sample {
        name: String,
        seconds: f64,
        weight: f64,
        duration: f64,
    }
    #[derive(serde::Deserialize)]
    struct Vertex {
        index: usize,
        position: [f64; 3],
        normal: [f64; 3],
    }
    #[derive(serde::Deserialize)]
    struct Frame {
        name: String,
        dt: f64,
        samples: Vec<Sample>,
        vertices: Vec<Vertex>,
    }

    #[test]
    fn crossfades_match_three_clocks_weights_and_skinned_mesh() {
        let output = std::process::Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tools/animation-mixer-reference.mjs"
            ))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let sequences: Vec<Vec<Frame>> = serde_json::from_slice(&output.stdout).unwrap();
        let directory =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5");
        let character = Character::load(&directory).unwrap();
        let mut pose = Pose::new(&character);
        let mut positions = Vec::new();
        let mut normals = Vec::new();
        let mut frames = 0;
        let mut multi_blends = 0;
        for sequence in sequences {
            let mut mixer = Mixer::default();
            for frame in sequence {
                mixer.advance(&frame.name, frame.dt);
                let samples = mixer.samples();
                assert_eq!(samples.len(), frame.samples.len(), "frame {frames}");
                if samples.len() > 2 {
                    multi_blends += 1;
                }
                for expected in &frame.samples {
                    let actual = samples.iter().find(|s| s.name == expected.name).unwrap();
                    assert!(
                        (actual.weight - expected.weight).abs() < 1e-6,
                        "frame {frames}, {} weight {} != {}",
                        actual.name,
                        actual.weight,
                        expected.weight
                    );
                    assert!(
                        (actual.seconds.rem_euclid(expected.duration) - expected.seconds).abs()
                            < 1e-9,
                        "frame {frames}, {} action clock",
                        actual.name
                    );
                }
                pose.sample_blended(&character, &samples).unwrap();
                pose.positions(&character, &mut positions);
                pose.normals(&character, &mut normals);
                for vertex in frame.vertices {
                    let error = (0..3)
                        .map(|i| (positions[vertex.index][i] as f64 - vertex.position[i]).powi(2))
                        .sum::<f64>()
                        .sqrt();
                    let normal_error = (0..3)
                        .map(|i| (normals[vertex.index][i] as f64 - vertex.normal[i]).powi(2))
                        .sum::<f64>()
                        .sqrt();
                    assert!(
                        error < 2e-5,
                        "frame {frames} {} vertex {} position error {error}",
                        frame.name,
                        vertex.index
                    );
                    assert!(
                        normal_error < 2e-5,
                        "frame {frames} {} vertex {} normal error {normal_error}",
                        frame.name,
                        vertex.index
                    );
                }
                frames += 1;
            }
        }
        assert!(frames > 500);
        assert!(
            multi_blends > 10,
            "exercise interrupted fades, not just pairs"
        );
    }
}
