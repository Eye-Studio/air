# Point Projection Fusion: Frame Scope

Research continuation of a2205cec, not another Specular-only trial. The earlier
Specular-only whole-frame cost gate failed. This trial adds primary, direct
lighting/shadow and Glass callers using the SAME shared WGSL transform.
No resolution/detail/root tolerance change, no extra normal-frame GPU maps or
dispatches. Source-only replacements use original bind-group layouts. The
pipeline bank is never mutated: a scoped proxy supplies candidate pipelines.

## Ownership And Scope

`rhi/specular-source-candidate.mjs` accepts an optional frame target tap. Active
roles are obtained from a real non-output-only dispatch before compilation;
unused cached roles are not compiled. Metadata must not retain finished encoder
or scene/effects binding handles. Plan/bank/view changes fall back to original;
an armed incompatible comparison is cancelled and latched, not left pending.

QA entry: prior pointFusion URL plus `#point-fusion-all`. The existing page's
RHI captured factory functions before installation. A plain scene reentry was
therefore insufficient. The explicit QA reentry button uses normal teardown,
rebinds unchanged local rhi/webgpu.js and rhi.js, restores fixed QA parameters,
then uses normal SceneHost.start without a page reload. This is QA-only, not a
game lifecycle patch or a startup-speed claim. Factory tap/controls are in
`tests/helpers/frame-target-tap.mjs` and `point-fusion-reentry.mjs`.

The original target dispatch is invoked at the same view slot; public drawView
is NOT called twice. Exact comparison clears all seven owned world fields with
runtime-uniform poison before EACH world dispatch, separately poisons snapshot
textures and readback buffers, then compares pixel words (not padding).
Fields: pre-atmosphere HDR, atmosphere color, primary normal/depth rgba32float,
albedo, material, auxiliary UV and direct lighting. Final late actor raster,
optics, headset/native and moving-view acceptance remain separate.

## Gates Declared Before Cost

First original/original control, then original/candidate: ALL seven fields
finite, zero word differences, nonzero reference RGB. Numeric/copy/readback
frames are excluded from cost. Fresh original/candidate/original240-submission
bursts; last120 GPU timestamp samples per snapshot, not foreground FPS. Require
>=2% lower whole-GPU median versus BOTH controls, p95 no more than5% worse.
Never convert an isolated query-kernel gain into a game FPS claim.

## Initial Actual GPU Evidence

Same existing Chrome3/tab1570325110, fixed Earth788x559. Both full/full control
and candidate comparisons PASS: all7fields exact, invalid0.15 bank keys describe
14 unique source replacements (glass aliases glassCompose). An external selected
aerial-field runtime is not automatically replaced by the active-bank proxy;
do not claim its private producer/resolve sources were optimized.
Raw structured reports in `docs/evidence/point-fusion-frame-2026-11-02/`.
Complete-frame cost gate PASSED: original/candidate/original medians
41.287680 / 38.535168 / 41.025536 ms; p95 52.1043968 / 49.348608 /
52.1109504 ms. Candidate is 6.67% and 6.07% faster against both controls;
no p95 regression. These are bounded submitted GPU frames, NOT foreground FPS.
Source reports attest original240/candidate0 then candidate240/fallback0/
comparison0 then original480/candidate0 (counters include the unmeasured
inter-burst frames). Heavy source preparation was already complete.

Real omitted-world negative control PASSED detection: all12,333,776 channel
words across seven fields invalid/different, negativeControl/detected true,
comparison pass false. Original dispatch restores actual visible targets after
the diagnostic copies; subsequent frames latch original-only fallback. Failure
reports remain sticky. Fresh preparation reuses heavy device-local variants.

Wider field-of-view via actual settings slider End (150 degrees) also PASSED
seven-field comparison, differences0/invalid0; HDR nonzero1,313,193 versus
1,258,650 initial. The screenshot confirms changed rays. QA freezes dt=0, so
keyboard camera motion does not establish moving-view acceptance. Do not claim
ordinary moving/default/native/public acceptance from this changed-FOV test.

Shared production integration is prepared separately on clean origin/main:
point-sample-fusion-registration.mjs in browser/native/test loaders, final
manifest transform AFTER continuation/directional/pruning rewrites, bank guard
clear/dry/single-point-v3 with explicit options.pointSampleFusion=false opt-out.
Unsupported full/overview/v4/water/cloud banks unchanged. Ordinary runtime and
public release still require their own acceptance. This has not been deployed.

Integration successor4d133dcc pushed on codex/point-fusion-release-20261102,
clean release worktree solar-parent-release-20261101. Independent Dirac review
caught constructor opt-out shadowed by compilePass options; fixed capturing the
preference outside that function. Twelve actual bank-routing host tests pass.
Release bounded full2895/2869PASS26skip0fail; assembly/build131.9s/Cargooffline
PASS. Research focused61PASS/Naga0skip. No paid Cursor retries. Ordinary final
bundle app6fbe153e23 now loading in the same Chrome tab, not accepted yet.

Successor delivery COMPLETE: runtime4d133dcc MAIN/public, CI41435472192SUCCESS;
publicapp4e03b5571d exactHTTPS revision/HTML/bundle/UIhash PASS. Same-tab public
Earth terrain/atmosphere/base reflections ready/errors0/menu returnPASS. No
foreground publicFPS/globalquality/nativeplay claim. Final receipt and public
proof live in CLEANrelease docs/point-fusion-release-2026-11-02.md; docseeb17e78.
