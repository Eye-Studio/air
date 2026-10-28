# Exact Unbounded Body Visibility Candidate

## Implementation

`shaders/webgpu/ray-intersections.js` now emits `gravityBodyOccluded`.
It uses the same global scalar root, sphere roots, thresholds and footprint
masking as the existing nearest-distance query, but returns true immediately
after an accepted opaque root. Otherwise it retains explicit terrain traversal
and its origin-dependent minimum ray parameter. Directions are not normalized.
Worldless profiles emit constant false, with no terrain dependencies.

`shaders/webgpu/ray-atmosphere.js` uses it ONLY for the unbounded solar
occlusion predicate. View clipping and finite-light distance consumers remain
unchanged. No ABI, pass, uniform, quadrature, terrain resolution, texture,
extinction or energy-unit change. Browser/native use the same shared source.

This cannot eliminate the expensive global root search itself. It saves only
an otherwise unnecessary explicit-patch traversal after a known opaque hit.
An inner sphere based on globalRelief[4] was rejected: that certificate does
not cover explicit DEM-owned valleys and footprint transitions.

## Evidence

- Independent Codex air_shaders review found the boolean specialization exact
  under the preserved gates; no performance or GPU claim from that review.
- `node --test tests/gravity-body-occlusion.test.mjs` executes assembled WGSL
  bodies translated to JS across48,384 mocked root/mask/threshold cases. Tests
  also exercise worldless emission and near-terrain roots below10mm.
- `tests/gravity-body-occlusion-gpu.html`: actual browser GPU readback passed
  24,192 cases per sphere/global variant, with poisoned output and traversal
  counts. Skipped explicit queries3276/3150, respectively. Roots and masks are
  mocked: this proves predicate/control-flow equivalence, NOT geometric terrain
  accuracy, visual agreement, whole-frame speed or solar-query cost attribution.
- Targeted24Node tests passed; later absent-world4passed/1explicit Naga-host
  skip. Historical solar/source hashes remain pinned, using reviewed exact
  adapters instead of replacing the original hashes.
- Canonical native `run-native.ps1 -CheckOnly -LibClangPath ...` passed18.53s,
  including21shared/81profile WGSL modules through Naga and all Rust targets.
  No native application or real native GPU execution from this check.

## Open Acceptance

The full-suite first run exposed historical-source adapters and a mock-only
secondary-sky fixture missing the new predicate. Those adapters were updated;
final full suite:2280tests,2261passed,19explicit skips,0failures,47.263s.
The prior dry indexed-base candidate also required its sky-split test to check
the actual indexed legCount access rather than the former aggregate local.
The parked/untracked secondary-sky fixture received only its mock predicate
adapter; its broader implementation remains outside this candidate's release.

`npm run build` passed; bundleapp.9f9fd92611.js, dirty7bcbae98 provenance,
observed bundling90.8s (separate from data prebuild). Existing trusted HTTPS
server4173 serves it; no server/native-app restart or new tab. The public game
was returned to menu before measuring the candidate to avoid two GPU scenes.
Existing QA tab1570324445 now runs the local candidate Earth with pass metrics.
At16:07:50Z trace/directPrepare/resolve/output were ready and atmosphere was
actively compiling. Do not reload or call early-core output a full-ready result.

Ordinary local image/errors, matched full-ready frame timing and reverse
comparison remain OPEN. Public9f78af7a is unchanged; this is not yet a deployed
fix for the measured atmosphere92.8/total125.4ms Planet bottleneck.
