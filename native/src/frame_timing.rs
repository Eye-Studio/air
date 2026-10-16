//! Allocation-free CPU wall-time statistics, not GPU timestamp measurements.
//! Durations supplied by callers may include CPU waiting for GPU or presentation.

pub const FRAME_TIMING_SAMPLE_COUNT: usize = 120;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FrameTimingSample {
    pub preparation_ms: f64,
    pub acquire_ms: f64,
    pub encode_submit_ms: f64,
    pub present_ms: f64,
    pub interval_ms: f64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TimingDistribution {
    pub median_ms: f64,
    pub p95_ms: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FrameTimingSummary {
    pub preparation: TimingDistribution,
    pub acquire: TimingDistribution,
    pub encode_submit: TimingDistribution,
    pub present: TimingDistribution,
    pub interval: TimingDistribution,
    pub sample_count: usize,
}

/// Non-overlapping batches of exactly 120 valid samples.
#[derive(Clone, Debug, PartialEq)]
pub struct FrameTimingWindow {
    samples: [FrameTimingSample; FRAME_TIMING_SAMPLE_COUNT],
    count: usize,
    last_summary: Option<FrameTimingSummary>,
}

impl Default for FrameTimingWindow {
    fn default() -> Self {
        Self {
            samples: [FrameTimingSample::default(); FRAME_TIMING_SAMPLE_COUNT],
            count: 0,
            last_summary: None,
        }
    }
}

impl FrameTimingWindow {
    /// Rejects any nonfinite or negative field without changing any state.
    /// Returns a summary only when a complete batch has been recorded.
    pub fn record(&mut self, sample: FrameTimingSample) -> Option<FrameTimingSummary> {
        if ![
            sample.preparation_ms,
            sample.acquire_ms,
            sample.encode_submit_ms,
            sample.present_ms,
            sample.interval_ms,
        ]
        .iter()
        .all(|value| value.is_finite() && *value >= 0.0)
        {
            return None;
        }

        self.samples[self.count] = sample;
        self.count += 1;
        if self.count != FRAME_TIMING_SAMPLE_COUNT {
            return None;
        }

        let summary = FrameTimingSummary {
            preparation: self.distribution(|s| s.preparation_ms),
            acquire: self.distribution(|s| s.acquire_ms),
            encode_submit: self.distribution(|s| s.encode_submit_ms),
            present: self.distribution(|s| s.present_ms),
            interval: self.distribution(|s| s.interval_ms),
            sample_count: FRAME_TIMING_SAMPLE_COUNT,
        };
        self.count = 0;
        self.last_summary = Some(summary);
        Some(summary)
    }

    /// Discards both the partial batch and the last completed summary.
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn latest(&self) -> Option<&FrameTimingSummary> {
        self.last_summary.as_ref()
    }

    fn distribution(&self, field: fn(&FrameTimingSample) -> f64) -> TimingDistribution {
        let mut sorted: [f64; FRAME_TIMING_SAMPLE_COUNT] =
            std::array::from_fn(|index| field(&self.samples[index]));
        // Unstable sorting uses no heap allocation. All entries are validated.
        sorted.sort_unstable_by(f64::total_cmp);
        let lower = sorted[FRAME_TIMING_SAMPLE_COUNT / 2 - 1];
        let upper = sorted[FRAME_TIMING_SAMPLE_COUNT / 2];
        // This midpoint avoids overflow for finite, nonnegative inputs.
        let median_ms = lower + (upper - lower) / 2.0;
        // Nearest-rank p95: zero-based index ceil(0.95 * n) - 1 (113 for n=120).
        let p95_index = (95 * FRAME_TIMING_SAMPLE_COUNT).div_ceil(100) - 1;
        TimingDistribution {
            median_ms,
            p95_ms: sorted[p95_index],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(value: f64) -> FrameTimingSample {
        FrameTimingSample {
            preparation_ms: value,
            acquire_ms: value * 2.0,
            encode_submit_ms: value * 3.0,
            present_ms: value * 4.0,
            interval_ms: value * 5.0,
        }
    }

    #[test]
    fn even_median_and_nearest_rank_p95_for_every_field() {
        let mut window = FrameTimingWindow::default();
        assert_eq!(window.latest(), None);
        for value in (2..=120).rev() {
            assert_eq!(window.record(sample(value as f64)), None);
        }
        let summary = window.record(sample(1.0)).unwrap();
        assert_eq!(summary.sample_count, 120);
        for (distribution, scale) in [
            (summary.preparation, 1.0),
            (summary.acquire, 2.0),
            (summary.encode_submit, 3.0),
            (summary.present, 4.0),
            (summary.interval, 5.0),
        ] {
            assert_eq!(distribution.median_ms, 60.5 * scale);
            assert_eq!(distribution.p95_ms, 114.0 * scale);
        }
        assert_eq!(window.latest(), Some(&summary));
    }

    #[test]
    fn invalid_samples_do_not_mutate_any_state() {
        let mut window = FrameTimingWindow::default();
        for _ in 0..120 {
            window.record(sample(1.0));
        }
        for _ in 0..119 {
            window.record(sample(2.0));
        }
        let before = window.clone();
        for invalid in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -1.0] {
            for field in 0..5 {
                let mut bad = sample(3.0);
                match field {
                    0 => bad.preparation_ms = invalid,
                    1 => bad.acquire_ms = invalid,
                    2 => bad.encode_submit_ms = invalid,
                    3 => bad.present_ms = invalid,
                    _ => bad.interval_ms = invalid,
                }
                assert_eq!(window.record(bad), None);
                assert_eq!(window, before);
            }
        }
        assert_eq!(
            window.record(sample(2.0)).unwrap().preparation.median_ms,
            2.0
        );
    }

    #[test]
    fn clear_discards_summary_and_partial_history() {
        let mut window = FrameTimingWindow::default();
        for _ in 0..120 {
            window.record(sample(7.0));
        }
        window.record(sample(99.0));
        window.clear();
        assert_eq!(window, FrameTimingWindow::default());
        for _ in 0..119 {
            assert_eq!(window.record(sample(3.0)), None);
            assert_eq!(window.latest(), None);
        }
        assert_eq!(
            window.record(sample(3.0)).unwrap().preparation.median_ms,
            3.0
        );
    }

    #[test]
    fn two_complete_batches_do_not_overlap() {
        let mut window = FrameTimingWindow::default();
        for _ in 0..119 {
            assert_eq!(window.record(sample(1.0)), None);
        }
        let first = window.record(sample(1.0)).unwrap();
        for _ in 0..119 {
            assert_eq!(window.record(sample(9.0)), None);
            assert_eq!(window.latest(), Some(&first));
        }
        let second = window.record(sample(9.0)).unwrap();
        assert_eq!(first.preparation.median_ms, 1.0);
        assert_eq!(second.preparation.median_ms, 9.0);
        assert_eq!(second.preparation.p95_ms, 9.0);
        assert_eq!(second.sample_count, 120);
        assert_eq!(window.latest(), Some(&second));
    }

    #[test]
    fn zero_and_maximum_finite_samples_remain_finite() {
        for value in [0.0, f64::MAX] {
            let mut window = FrameTimingWindow::default();
            let input = FrameTimingSample {
                preparation_ms: value,
                acquire_ms: value,
                encode_submit_ms: value,
                present_ms: value,
                interval_ms: value,
            };
            for _ in 0..119 {
                assert_eq!(window.record(input), None);
            }
            let summary = window.record(input).unwrap();
            assert_eq!(summary.preparation.median_ms, value);
            assert_eq!(summary.preparation.p95_ms, value);
        }
    }
}
