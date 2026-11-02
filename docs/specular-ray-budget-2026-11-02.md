# Same-Frame Specular Ray Budget

Opt-in research, not a default or a public performance fix.

## Method

Reuse actual primary G-buffer views. Classify opaque reflective spheres, trace
even/even view-local anchors, export current secondary guides and radiance,
admit only continuous four-anchor neighborhoods, reconstruct, then run native
repair for rejected pixels. Compose with each pixel's original material/base.
Admission is explicitly approximate, not a geometric visibility proof. Actor,
water, unknown classes and discontinuities remain native. Shared WGSL factories
have no browser shading formula fork; native host integration is not done.

Sources: `shaders/webgpu/specular-ray-budget.mjs`,
`shaders/webgpu/specular-budget-admission.mjs`, `rhi/specular-budget-owner.mjs`.
The loopback-only `tests/specular-signal-runtime.html?budget=1` captures original
pipeline sources before app startup. Production defaults remain untouched.

## Gates

Declared before the first successful budget quality readback: finite HDR,
nonzero reference, exact packed alpha, max RGB absolute error <=0.02,
RGB RMS <=0.001, nonzero completed anchors/admitted cells/reused followers.
Full-rate transformed control must be bit exact. Numeric comparison frames
include reference/copy/readback work and are excluded from cost acceptance.

Before reading the first cost result: use fresh full/budget/full 240-frame
bursts in the same loaded scene; require >=10% whole-GPU median reduction
against BOTH controls and <=2% p95 regression. Fixed-view success is insufficient
for default promotion: moving/discontinuity images and host parity remain open.

## Actual Fixed-View GPU Evidence

Earth 788x559, all existing scene/material settings unchanged. The QA's existing
spheres have roughness 0.05; minimum eligible roughness 0.03 was selected before
the first successful budget result. No quality gate was loosened after data.

`docs/evidence/specular-reconstruction-2026-11-02/budget-fixed-hdr.json`:
max absolute error 0.000244140625, RMS 0.000003261755238652031,
654 RGB halfword differences, alpha differences 0, invalid 0,
1258650 nonzero reference channels. Eligible pixels 23782, anchors 5957,
admitted cells 256, reused reflective followers 410, repair mask nonzero 434125.
All five heavy transformed pipelines reused device-local cache on preparation;
this is not disk persistence or cold-start performance evidence.

Original full-rate comparison is exact (budget-full-control.json). An initial
diagnostic readback called getMappedRange twice on overlapping repair ranges;
it failed and restored canonical reference. Cached mapped diagnostic arrays fix
that host error. A failed readback is not a successful quality or timing run.

## Whole-Frame Cost: Rejected

Three completed manual 240-submitted-frame bursts, same live device/view,
no debug comparison armed; each snapshot contains the most recent 120 GPU
timestamp samples, with no pass truncation or GPU error:

| Mode | Whole GPU median ms | p95 ms | Specular median ms |
| --- | ---: | ---: | ---: |
| Original before | 45.842432 | 56.7607296 | 18.546688 |
| Budget | 57.147392 | 70.1956096 | 29.622272 |
| Original restored | 47.841280 | 59.047936 | 19.431424 |

Raw `budget-cost-full-before.json`, `budget-cost-approximate.json` and
`budget-cost-full-after.json` are in the same evidence directory. Budget is
19.45--24.66% slower than the two controls, not an optimization. Actual display
scheduling was not foreground FPS; do not convert these GPU samples to a claimed
playable frame rate. Other pass costs stayed close; the extra cost is primarily
inside the two Specular sweeps. Only 410 reflective followers were saved, while
the two tiled schedules/variant guards/export/repair were paid. No claim that
the entire difference is dispatch overhead alone is supported by these samples.

This specific conservative two-sweep method is CLOSED for this scene. Do not
repeat it unchanged, loosen image gates to manufacture acceptance, or promote
it to main/public. Moving-camera/native/default gates were not run after the
cost failure. Full-reference mode is restored. The hypothesis needs a material
algorithmic change and a much larger useful reuse population before another
cost trial; another branch/date/cache warmup is not such a change.

Focused tests: 27 PASS, 0 skip, including actual Naga validation of all five
transformed stages and five small kernels. Independent Codex worker supplied
the host regression that rejects overlapping getMappedRange accesses and
requires one map/range access per diagnostic readback plus cleanup. It uses
synthetic buffer contents, not a second GPU-image proof. Final QA-only panel
position, mode-failure display and synchronous submit-error latch were fixed
after the measured run; these UI/error-path changes are not runtime-validated
by the earlier captures.

Final complete Node suite: 2948 total, 2917 PASS, 31 skip, 0 fail,52.945s.
Assembly/unresolved-function check PASS (not shader execution). Production
build PASS134.9s, app1301a9c127/character3a4ffd4548/stylesbe87a848e6;
this new obfuscated app was NOT the measured app and is not deployed.
Cargo offline check PASS; active generated WGSL checks are not native host
integration of these optional factories. Build/native logs are retained beside
the raw reports. Same existing Chrome tab returned to the game menu; console
errors empty. No extra server/native window/paid Cursor retry was started.
