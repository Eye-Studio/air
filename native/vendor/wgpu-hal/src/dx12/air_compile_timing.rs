//! Opt-in wall-clock diagnostics; this module does not alter compilation.

use std::{ffi::OsStr, io::Write, time::Instant};

const SHADER: &str = "specularSolarLighting";
const ENV: &str = "AIR_DX12_COMPILE_PHASES";

fn selected(setting: Option<&OsStr>, shader: Option<&str>) -> bool {
    shader == Some(SHADER) && setting == Some(OsStr::new(SHADER))
}

#[derive(Clone, Copy)]
enum State {
    Started,
    Ready,
    Error,
    Aborted,
}

fn record(phase: &'static str, state: State, elapsed: std::time::Duration) -> serde_json::Value {
    let (state, wall_ms) = match state {
        State::Started => ("started", None),
        State::Ready => ("ready", Some(elapsed.as_secs_f64() * 1000.0)),
        State::Error => ("error", Some(elapsed.as_secs_f64() * 1000.0)),
        State::Aborted => ("aborted", Some(elapsed.as_secs_f64() * 1000.0)),
    };
    serde_json::json!({
        "airDx12CompilePhase": 1,
        "shader": SHADER,
        "phase": phase,
        "state": state,
        "wallMs": wall_ms,
    })
}

fn emit(phase: &'static str, state: State, elapsed: std::time::Duration) {
    let record = record(phase, state, elapsed);
    // Diagnostics must not turn an unavailable stderr into a compilation failure.
    let _ = writeln!(std::io::stderr().lock(), "{}", record);
}

/// Checks the exact selection without starting a clock or emitting a record.
pub fn enabled(shader: Option<&str>) -> bool {
    if shader != Some(SHADER) {
        return false;
    }
    let setting = std::env::var_os(ENV);
    selected(setting.as_deref(), shader)
}

/// Starts diagnostics only for the exact environment and shader selection.
pub fn start(shader: Option<&str>, phase: &'static str) -> Option<Timer> {
    if !enabled(shader) {
        return None;
    }
    let timer = Timer {
        started: Instant::now(),
        phase,
        unfinished: true,
    };
    emit(phase, State::Started, std::time::Duration::ZERO);
    Some(timer)
}

/// An unfinished phase emits `aborted` when dropped, including during unwinding.
pub struct Timer {
    started: Instant,
    phase: &'static str,
    unfinished: bool,
}

impl Timer {
    /// Emits exactly one terminal record and consumes the timer.
    pub fn finish(mut self, success: bool) {
        self.unfinished = false;
        emit(
            self.phase,
            if success { State::Ready } else { State::Error },
            self.started.elapsed(),
        );
    }
}

impl Drop for Timer {
    fn drop(&mut self) {
        if self.unfinished {
            self.unfinished = false;
            emit(self.phase, State::Aborted, self.started.elapsed());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn selection_requires_both_exact_values() {
        let values = [
            None,
            Some(""),
            Some("1"),
            Some("true"),
            Some("all"),
            Some("specularsolarlighting"),
            Some(" specularSolarLighting"),
            Some("specularSolarLighting "),
            Some("specularSolarLighting\n"),
            Some("specularSolarLighting,other"),
            Some(SHADER),
        ];
        for setting in values {
            for shader in values {
                assert_eq!(
                    selected(setting.map(OsStr::new), shader),
                    setting == Some(SHADER) && shader == Some(SHADER),
                    "setting={setting:?}, shader={shader:?}",
                );
            }
        }
    }

    #[test]
    fn started_record_has_null_elapsed_and_exact_fields() {
        assert_eq!(
            record("dxc", State::Started, Duration::from_secs(1)),
            serde_json::json!({
                "airDx12CompilePhase": 1,
                "shader": SHADER,
                "phase": "dxc",
                "state": "started",
                "wallMs": null,
            }),
        );
    }

    #[test]
    fn terminal_records_have_finite_nonnegative_milliseconds() {
        for (state, expected) in [
            (State::Ready, "ready"),
            (State::Error, "error"),
            (State::Aborted, "aborted"),
        ] {
            for elapsed in [Duration::ZERO, Duration::from_micros(1250), Duration::MAX] {
                let value = record("phase\"\n", state, elapsed);
                assert_eq!(value.as_object().unwrap().len(), 5);
                assert_eq!(value["airDx12CompilePhase"], 1);
                assert_eq!(value["shader"], SHADER);
                assert_eq!(value["phase"], "phase\"\n");
                assert_eq!(value["state"], expected);
                let wall_ms = value["wallMs"].as_f64().unwrap();
                assert!(wall_ms.is_finite() && wall_ms >= 0.0);
                assert_eq!(wall_ms, elapsed.as_secs_f64() * 1000.0);
                let encoded = serde_json::to_string(&value).unwrap();
                assert!(!encoded.contains('\n'));
                assert_eq!(
                    serde_json::from_str::<serde_json::Value>(&encoded).unwrap(),
                    value
                );
            }
        }
    }
}
