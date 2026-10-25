//! Bounded hollow-torus patch coverage + hysteresis for native orbital shell contacts.
//! Tessellation budgets come from `air_physics::orbital_shell` (2 mm chord, 0.25 m wall).

/// Inclusive world-arc cell range for one local collision patch.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PatchRange {
    pub i0: i64,
    pub i1: i64,
}

/// Chord/sagitta tessellation budget (tube φ and major-arc longitudinal).
pub const MAX_CHORD_ERROR: f64 = air_physics::orbital_shell::MAX_CHORD_ERROR;
pub const WALL_THICKNESS: f64 = air_physics::orbital_shell::WALL_THICKNESS;
/// Nominal cover half-length (meters) when cells are shorter than this.
pub const PATCH_HALF_ARC_M: f64 = 8.0;
/// Nominal core half-length (meters) for hysteresis when cells are short.
pub const PATCH_CORE_ARC_M: f64 = 4.5;
/// Max arc span for one compound cluster when covering distant dynamics.
pub const PATCH_MAX_SPAN_M: f64 = 64.0;
/// Within-cell core fraction: rebuild only after leaving this share of a cell.
pub const PATCH_CELL_CORE_FRAC: f64 = 0.45;
/// Jolt convex round — must stay inside the contact budget with tessellation.
pub const CONVEX_RADIUS: f32 = 0.001;
/// Total resting/contact penetration budget (tessellation + convex + numeric).
pub const CONTACT_ERROR_BUDGET: f64 = 0.005;

/// Equal-chord count so sagitta R(1−cos(π/n)) ≤ max_err.
pub fn segments_for_radius(radius: f64, max_err: f64) -> usize {
    let r = radius.max(1e-6);
    let err = max_err.clamp(1e-6, r * 0.5);
    // Avoid cancellation in acos(1 - err/r), and do not cap away the budget.
    let half = 2.0 * (err / (2.0 * r)).sqrt().asin();
    let n = (std::f64::consts::PI / half.max(1e-9)).ceil() as usize;
    n.max(16)
}

pub fn chord_error(radius: f64, segments: usize) -> f64 {
    let n = segments.max(3) as f64;
    radius * (1.0 - (std::f64::consts::PI / n).cos())
}

pub fn tube_segments(tube_radius: f64) -> usize {
    air_physics::orbital_shell::tube_segments(tube_radius)
}

/// Longitudinal cell length from major-radius chord-error bound.
/// `L = sqrt(8·R·ε)` (small-angle sagitta ≈ L²/(8R)); independent of tube φ spacing.
pub fn arc_cell_length(major_radius: f64) -> f64 {
    air_physics::orbital_shell::arc_cell_length(major_radius)
}

pub fn major_cell_sagitta(major_radius: f64, cell: f64) -> f64 {
    let r = major_radius.max(1.0);
    let theta = cell / r;
    r * (1.0 - (theta * 0.5).cos())
}

pub fn arc_index_at_angle(major_radius: f64, angle: f64) -> i64 {
    let cell = arc_cell_length(major_radius);
    (angle * major_radius / cell).floor() as i64
}

/// Cover half-width in meters. Short cells use ±HALF (and at least half a
/// cell). Long cells stay single-cell except within CORE of a cell edge,
/// where the range expands by one neighbor for join overlap.
pub fn cover_half_m(major_radius: f64) -> f64 {
    let cell = arc_cell_length(major_radius);
    if cell + 1e-9 >= PATCH_MAX_SPAN_M {
        PATCH_HALF_ARC_M
    } else {
        PATCH_HALF_ARC_M.max(0.5 * cell)
    }
}

/// Core half-width for hysteresis: nominal CORE, never larger than cover.
pub fn core_half_m(major_radius: f64) -> f64 {
    PATCH_CORE_ARC_M.min(cover_half_m(major_radius))
}

/// Live body sample used for volume + swept seam coverage.
#[derive(Clone, Copy, Debug)]
pub struct RingBodyArc {
    pub angle: f64,
    pub radius: f64,
    pub arc_speed: f64,
}

/// Geometric arc-meter span of generated cells `[i0, i1]` (half-open end).
pub fn patch_arc_span(major_radius: f64, active: PatchRange) -> (f64, f64) {
    let cell = arc_cell_length(major_radius);
    (
        active.i0 as f64 * cell,
        (active.i1 + 1) as f64 * cell,
    )
}

/// Lead distance that forces the next stable cell before departure.
/// Includes body radius, swept motion, and hysteresis CORE (never beyond
/// generated geometry — CORE only advances the *desired* range).
pub fn body_lead_m(body_radius: f64, arc_speed: f64, dt: f64, major_radius: f64) -> f64 {
    let sweep = arc_speed.abs() * dt.max(0.0);
    body_radius.max(0.0) + sweep + core_half_m(major_radius)
}

/// Inclusive cell range covering a body with volume + swept lead so the next
/// cell is added *before* departure (overlap + hysteresis).
pub fn patch_range_for_body(
    major_radius: f64,
    angle: f64,
    body_radius: f64,
    arc_speed: f64,
    dt: f64,
) -> PatchRange {
    let cell = arc_cell_length(major_radius);
    let s = angle * major_radius;
    let lead = body_lead_m(body_radius, arc_speed, dt, major_radius);
    if cell + 1e-9 >= PATCH_MAX_SPAN_M {
        let idx = (s / cell).floor() as i64;
        let local = s - idx as f64 * cell;
        let mut i0 = idx;
        let mut i1 = idx;
        if local - lead < 0.0 {
            i0 = idx - 1;
        }
        if local + lead > cell {
            i1 = idx + 1;
        }
        return PatchRange { i0, i1 };
    }
    let half = cover_half_m(major_radius).max(lead);
    patch_range_for_arc_span(major_radius, s - half, s + half)
}

/// Inclusive cell range covering `angle` (center-only; radius/speed = 0).
pub fn patch_range_for_angle(major_radius: f64, angle: f64) -> PatchRange {
    patch_range_for_body(major_radius, angle, 0.0, 0.0, 0.0)
}

fn patch_range_for_arc_span(major_radius: f64, s0: f64, s1: f64) -> PatchRange {
    let cell = arc_cell_length(major_radius);
    let i0 = (s0 / cell).floor() as i64;
    let i1 = ((s1 / cell).ceil() as i64 - 1).max(i0);
    PatchRange { i0, i1 }
}

/// Stable global arc id for a patch range. Encodes both ends so a one-cell
/// patch and a two-cell join overlap do not collide.
pub fn patch_stable_id(range: PatchRange) -> i64 {
    let span = (range.i1 - range.i0).clamp(0, 7);
    range.i0.wrapping_mul(8).wrapping_add(span)
}

/// True when body volume + swept motion lie strictly WITHIN generated geometry.
/// No out-of-geometry CORE allowance: `[s - margin, s + margin] ⊆ [lo, hi]`.
pub fn patch_covers_body(
    major_radius: f64,
    active: PatchRange,
    angle: f64,
    body_radius: f64,
    arc_speed: f64,
    dt: f64,
) -> bool {
    let (lo, hi) = patch_arc_span(major_radius, active);
    let s = angle * major_radius;
    let margin = body_radius.max(0.0) + arc_speed.abs() * dt.max(0.0);
    s - margin >= lo - 1e-9 && s + margin <= hi + 1e-9
}

/// Center-only coverage (radius/speed 0): still strictly inside geometry.
pub fn patch_covers_core(major_radius: f64, active: PatchRange, angle: f64) -> bool {
    patch_covers_body(major_radius, active, angle, 0.0, 0.0, 0.0)
}

/// Cluster live bodies into bounded disjoint patches (volume + swept lead).
pub fn patch_clusters_for_bodies(
    major_radius: f64,
    bodies: &[RingBodyArc],
    dt: f64,
) -> Vec<PatchRange> {
    if bodies.is_empty() {
        return vec![patch_range_for_angle(major_radius, 0.0)];
    }
    let cell = arc_cell_length(major_radius);
    if cell + 1e-9 >= PATCH_MAX_SPAN_M {
        let mut ranges: Vec<PatchRange> = bodies
            .iter()
            .map(|b| patch_range_for_body(major_radius, b.angle, b.radius, b.arc_speed, dt))
            .collect();
        ranges.sort_by_key(|r| (r.i0, r.i1));
        ranges.dedup();
        let mut merged: Vec<PatchRange> = Vec::new();
        for r in ranges {
            if let Some(last) = merged.last_mut() {
                if r.i0 <= last.i1 + 1 {
                    last.i1 = last.i1.max(r.i1);
                    continue;
                }
            }
            merged.push(r);
        }
        // Cap each merged span to two cells so construction stays cheap.
        let mut capped: Vec<PatchRange> = Vec::new();
        for r in merged {
            let mut i0 = r.i0;
            while i0 <= r.i1 {
                let i1 = (i0 + 1).min(r.i1);
                capped.push(PatchRange { i0, i1 });
                i0 = i1 + 1;
            }
        }
        capped.sort_by_key(|r| (r.i0, r.i1));
        capped.dedup();
        return capped;
    }

    let half = cover_half_m(major_radius);
    let mut samples: Vec<(f64, f64)> = bodies
        .iter()
        .map(|b| {
            let lead = body_lead_m(b.radius, b.arc_speed, dt, major_radius);
            (b.angle * major_radius, half.max(lead))
        })
        .collect();
    samples.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));

    let mut clusters: Vec<PatchRange> = Vec::new();
    let mut start = samples[0].0;
    let mut start_pad = samples[0].1;
    let mut prev = samples[0].0;
    let mut prev_pad = samples[0].1;
    for &(s, pad) in &samples[1..] {
        if s - start > PATCH_MAX_SPAN_M {
            clusters.push(patch_range_for_arc_span(
                major_radius,
                start - start_pad,
                prev + prev_pad,
            ));
            start = s;
            start_pad = pad;
        }
        prev = s;
        prev_pad = pad;
    }
    clusters.push(patch_range_for_arc_span(
        major_radius,
        start - start_pad,
        prev + prev_pad,
    ));
    clusters.sort_by_key(|c| (c.i0, c.i1));
    clusters.dedup();
    clusters
}

/// Cluster unwrapped body angles (center-only convenience for fixtures).
pub fn patch_clusters_for_angles(major_radius: f64, angles: &[f64]) -> Vec<PatchRange> {
    let bodies: Vec<RingBodyArc> = angles
        .iter()
        .map(|&angle| RingBodyArc {
            angle,
            radius: 0.0,
            arc_speed: 0.0,
        })
        .collect();
    patch_clusters_for_bodies(major_radius, &bodies, 0.0)
}

/// True when every body volume+sweep is strictly inside some active patch.
pub fn all_bodies_covered(
    major_radius: f64,
    actives: &[PatchRange],
    bodies: &[RingBodyArc],
    dt: f64,
) -> bool {
    bodies.iter().all(|b| {
        actives
            .iter()
            .any(|&p| patch_covers_body(major_radius, p, b.angle, b.radius, b.arc_speed, dt))
    })
}

/// True when every listed angle center is strictly inside some active patch.
pub fn all_angles_covered(major_radius: f64, actives: &[PatchRange], angles: &[f64]) -> bool {
    let bodies: Vec<RingBodyArc> = angles
        .iter()
        .map(|&angle| RingBodyArc {
            angle,
            radius: 0.0,
            arc_speed: 0.0,
        })
        .collect();
    all_bodies_covered(major_radius, actives, &bodies, 0.0)
}
