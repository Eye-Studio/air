//! Clip selection mirrors the browser character controller, independently of skinning.
#[derive(Default)]
pub struct AnimationState {
    running: bool,
    air_time: f64,
    jump_boost: f64,
}

impl AnimationState {
    pub fn advance(
        &mut self,
        dt: f64,
        grounded: bool,
        moving: bool,
        sprinting: bool,
        vertical_speed: f64,
        horizontal_speed: f64,
        just_jumped: bool,
    ) -> &'static str {
        if just_jumped {
            self.jump_boost = 0.45;
        }
        self.jump_boost = (self.jump_boost - dt).max(0.0);
        self.air_time = if grounded { 0.0 } else { self.air_time + dt };
        if !grounded {
            self.running = false;
            if self.jump_boost > 0.0 && moving && horizontal_speed > 1.2 {
                return "runningJump";
            }
            if self.air_time < 0.4 || vertical_speed > 0.15 {
                return "jumping";
            }
            if (self.air_time > 0.55 && vertical_speed < 0.5) || vertical_speed < -1.5 {
                return "falling";
            }
            return "jumping";
        }
        if !self.running {
            self.running = moving && horizontal_speed > 0.45;
        } else if !moving || horizontal_speed < 0.12 {
            self.running = false;
        }
        if !self.running {
            "idle"
        } else if sprinting {
            "running2"
        } else {
            "running"
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_matches_browser_sequences_and_thresholds() {
        let output = std::process::Command::new("node")
            .arg(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tools/animation-state-reference.mjs"
            ))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let cases: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        let mut seen = std::collections::HashSet::new();
        let mut count = 0;
        for sequence in cases.as_array().unwrap() {
            let mut state = AnimationState::default();
            for f in sequence.as_array().unwrap() {
                let actual = state.advance(
                    f["dt"].as_f64().unwrap(),
                    f["grounded"].as_bool().unwrap(),
                    f["moving"].as_bool().unwrap(),
                    f["sprint"].as_bool().unwrap(),
                    f["vertical"].as_f64().unwrap(),
                    f["speed"].as_f64().unwrap(),
                    f["jump"].as_bool().unwrap(),
                );
                assert_eq!(
                    actual,
                    f["expected"].as_str().unwrap(),
                    "frame {count}: {f}"
                );
                seen.insert(actual);
                count += 1;
            }
        }
        assert!(count > 3000);
        assert_eq!(seen.len(), 6, "exercise all six shipped clips");
    }
}
