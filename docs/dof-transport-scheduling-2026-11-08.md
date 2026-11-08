# Optical Transport Scheduling

## Scope And Decision

The user's screenshot has distinct displaced sphere/shadow copies. Published
ordinary DOF still uses sparse 3/1/16 HDR gathers and remains broken at strong
defocus. This milestone does NOT fix that image or activate the physical path.
The full goal in `platform-parity-goal.md` remains active and incomplete.

The current physical alternative avoids those translated copies but has severe
moving/recovery grain and exceeds the frame budget. Before adding more samples,
measure scheduling overhead without changing physical transport or geometry.

Keep one measured change: the localhost-only dry-Lab optical controller requests
128x128 continuation capacity instead of 64x64. At 512x320 this reduces spatial
tiles from40 to12 and dispatched passes from624 to204. Low-level transport/view
defaults stay64; ordinary production DOF and all three selectors are unchanged.

`env/browser/optical-game.mjs` owns the explicit request. `rhi/webgpu.js` validates
and copies the dense integer pair, includes it in readiness identity and returns
a fresh status copy. Existing whole-view byte/device limits still apply; there
is no implicit resolution reduction, fallback or relaxation of validation.

With Direct+Specular+Glossy, records rise from6,225,920 to24,903,680 bytes
(+17.8125MiB). The same single reusable slot remains below32MiB. Total nominal
payload must still fit128MiB; borrowed scene resources/driver allocations are
not included. A larger view can therefore reject instead of silently proceeding.

## Controlled Hardware Evidence

Actual authored Lab:31 spheres,8 boxes,2 line lamps; full astronaut mesh,
root movement, two poses and camera movement over64 frames. D3D12 NVIDIA
GeForce RTX3060Ti/Ampere, driver32.0.16.2114, nonfallback adapter. Sequential
owned hidden jobs retain6GiB/120s/4GiB-free/256MiB-artifact guards. Every child
terminated with exit0 and empty GPU-error lists; no browser window was opened.

One variable changes in64/128/64 A/B/A. Shader bytes, aperture, rays, geometry,
features, sequence and camera are unchanged. Exclude first8 warmup frames and
instrumented frame32, leaving55 samples per run; use their medians.

| Component ms | 64 Before | 128 Candidate | 64 Repeat | Control Drift | Gain |
| --- | ---: | ---: | ---: | ---: | ---: |
| GPU encoder interval | 16.973824 | 11.796480 | 16.384000 | 3.536% | 29.273% |
| CPU recording | 11.8630 | 7.8809 | 11.7698 | 0.789% | 33.305% |

These are component gains, NOT game FPS. The GPU interval excludes pre-encoder
queue.writeBuffer transfers, CPU/BVH preparation, readback and ordinary post/UI/
simulation. CPU recording includes input staging and view encoding but not
CPU pose/plan/refit. Do not sum overlapping intervals into a whole-frame claim.
Even11.796ms exceeds a10ms GPU target before ordinary app work.

All60 A/B/A comparisons of five captured scene/focus/resolved/BVH/uniform/PNG
sets are byte-exact. All generated WGSL is byte-exact across capacities.
Fresh final-code point64 and moving-Lab128 execution also passes; all30 Lab
capture artifacts match the original uninstrumented moving-Lab control.
The final frame64 PNG was inspected: grain persists. Quality admission FAILS.

## Rejected Experiment

An explicit Sun-off policy removed only Direct solar visibility/lighting while
preserving local/base transport. Specular solar cannot be removed: it supplies
sky radiance on misses even with Sun off. Actual Sun A/B/A retained60 exact
capture comparisons, but GPU medians18.939904/18.808832/17.170432ms have9.800%
control drift and negative4.174% gain relative to the control average. No GPU
speedup is accepted. CPU-only5.413% improvement does not justify runtime knobs.

The new policy, shader adapter and associated runtime plumbing were removed.
Historical executed sources are retained in the Sun archives for audit, not
pretended to be current. Do not rerun this unchanged trial hoping for a pass.

## Reproduction And Durable Checks

- `tools/optical-game-gpu.mjs` accepts trailing `always 64` or `always 128`;
  `sun-off` is now rejected. It records adapter, capacity and separate CPU
  recording samples. The default tool capacity remains an explicit64 control.
- `tools/summarize-optical-scheduling.mjs` takes three absolute raw GPU folders
  and a fresh report path. It authenticates every artifact, cross-checks raw
  BigInt GPU timestamps, validates workload/adapter/sequence identity and compares
  all60 capture pairs. Pure numeric summaries do not claim raw parity by themselves.
- `tests/optical-scheduling-summary.test.mjs` covers drift/gain separation,
  warmup/profile exclusions, mutated workloads, artifact corruption, differing
  honestly repinned images and forged report timing values.
- `tests/optical-scheduling-evidence.test.mjs` rederives actual capacity/Sun
  timing gates,60 comparisons each, exact capacity WGSL and memory accounting.
- `docs/evidence/optical-scheduling-{capacity,solar}-{a,b,a2}-20261108/`
  retains executed source snapshots, raw timestamps and captures with sibling
  byte deduplication. Historical sources are authenticated, not current-pinned.
- `optical-scheduling-default-20261108` and `optical-scheduling-lab-20261108`
  are fresh final-code qualifications. Existing point/moving-Lab tests now pin
  these actual current sources; the latter retains its genuine original prior
  run and independently verifies all captured triangle positions and204 passes.

## Open Work

Do not deploy the noisy physical path as the screenshot fix. Next work must
address moving reconstruction/visibility and sampled transport cost together;
neither another CoC tweak nor a few translated HDR copies meets that requirement.
Preserve source energy, silhouettes, occlusion, full aperture and feature toggles.
Ordinary browser image/console/FPS, all three methods, Earth/water/native/XR,
startup and every original goal gate remain open. Browser Use is unavailable.
There is no production activation or deployment in this milestone.

## Integration Checks

Independent read-only integration review found no blocking contract/provenance
issue. Focused controller/RHI/planner32 tests and final GPU/evidence16 tests pass.
The complete Node suite (`--test-concurrency=2 --test-reporter=dot`) completed
with exit0. Shared pass assembly passes; these are not ordinary image/FPS checks.
Web build passes183.0s; `app.0e5d356250.js`, `character.e69f6e95be.js` and the
new page are served by the existing trusted HTTPS listenerPID5772/4173. Both
bundle responses match disk SHA256 exactly. No extra server/browser was started.
Offline `cargo check --manifest-path native/Cargo.toml --bin gl-native -j 2`
also passes, including shared generated WGSL Naga validation;58 existing
warnings remain. No native window or native optical GPU runtime was executed.
