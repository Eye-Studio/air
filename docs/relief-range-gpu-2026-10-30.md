# Relief Range GPU Probe And Closed Initial-Jump Trial

No production shader, scene, geometry, physics, default or deployment changed.
The initial-only jump trial below is CLOSED without a useful cost result.
The enclosure diagnostic remains private reusable tooling, not a portable
continuous-domain certificate or evidence that Earth FPS is fixed.

## Implementation

- tools/candidates/relief-interval-wgsl.mjs: empirical outward interval helpers,
  operand/result FTZ hulls, domain rejection, bit-neighbor padding. atan2 rejects
  zero-crossing/subnormal numerators and nonpositive denominators. Four-corner
  endpoint evaluations receive16384ULP padding; that is not a complete proof of
  all permitted GPU/compiler behavior.
- tools/relief-range-probe-fixture.mjs: same packed actor/frame and canonical
  field, interval position/projection/rational radial altitude, v3-only actor
  weight-one4x4 core. Unknown domains retain UNKNOWN. v1/v4 are unsupported by
  this candidate, not approximated or silently removed from the world.
- tools/candidates/relief-range-probe-report.mjs: ordered finite readbacks,
  explicit sample/validity markers, per-scenario coverage and negative controls
  restricted to normally valid indices. Reference samples test exponent bits
  BEFORE min/max so a nonfinite sample cannot be hidden by a reduction.
- tools/candidates/relief-range-initial-jump.mjs: one experimental positive-band
  initial advance, canonical scalar fallback/full budgets, no derivative-channel
  substitution. Pinned coordinate/sample/altitude/field functions reject drift.
  The endpoint is checked before state installation; contradictions retain the
  old state and deliberately invalidate the numeric advance-count channel.

The current [WGSL accuracy requirements](https://www.w3.org/TR/2026/CRD-WGSL-20261026/#floating-point-accuracy)
permit4096ULP error for bounded normal atan2 inputs; some zero/subnormal cases
have unbounded error. Basic-operation, normalization, interpolation and
transcendental uncertainty must ALL be covered before a portable certificate.
The128ULP normalization envelope and4e-6 scaled mix allowance here are empirical
probe limits, not a replacement proof. Seventeen samples do not prove the
interval between samples contains no first hit or tolerance-band entry.

## Actual NVIDIA Ampere Probe

One existing Chrome tab and trusted local HTTPS, six packets,1584ray segments.
The original1440cases/packets are retained;144non-axis cases are appended to
avoid an entirely axial/edge-only coverage test. Source DSM SHA7f8ce707...16447a
is authenticated by the existing fixture builder; parent remains synthetic100m.

| v3 packet | Enclosed /1584 | Unknown | Violations | Coupled control pair violations |
| --- | ---: | ---: | ---: | ---: |
| Flat | 92 | 1492 | 0 | 368 |
| Ridge | 92 | 1492 | 0 | 368 |
| Real513-square DSM | 360 | 1224 | 0 | 1440 |

Repair outputs agree bitwise; GPU/console errors empty. v1 and both v4 packets
return UNKNOWN for all cases by design. Coverage is limited, not universal.
The initial v1 receipt required only aggregate coverage and had a weaker control
gate; v2+ replaces that acceptance logic. v4+ also checks each reference sample
for nonfinite values. Do not cite an older PASS as the stronger gate.

On real DSM, empirical intervals outside the tolerance band:138positive,
212negative. Median field interval width16.183876m, maximum56.306976m. Neither
these counts nor widths are ray steps saved or permission to jump below ground.

Probe-v5 overhead-only timing: canonical complete scalar query2.011136ms vs
ONE interval evaluation0.024576ms. They compute DIFFERENT outputs. This is not
an80x optimization or a full-frame gain. Timestamp-only4warmup/16measured,
8dispatches/batch, AB/BA. One later nvidia-smi sample was P8/210/405MHz;
clocks were not locked or synchronized to samples. No maximum-performance claim.
Probe-v5 precedes helper-function extraction; its input hashes and historical
WGSL are retained, not presented as a timing of the later source shape.

## Initial Jump: Rejected

v1 attempted128m before the scalar loop:36real-DSM jumps, all9504root results
bit-exact, but28query-count differences (including2->3 evaluations). Strict
runner status FAIL is retained. Real-kernel median1.896448->1.974272ms: worse.

v2 attempts only when farther than the canonical first overrelaxed proposal:
8real-DSM jumps, all9504roots AND query counts bit-exact, control5996/repair0,
errors[]. Real-kernel median1.867776->1.888256ms: no useful gain. No query work
was saved in this dataset. Do not repeat this unchanged entry-only trial or
integrate it into a full scene merely because its numeric checks pass.

The final source additionally validates all four endpoint trace components,
positive rate/reach and tag0/1 before installation. Candidate query capacity1026
is explicit and applies only to this extra-query prototype; ordinary scalar
capacity remains1025. Counter1025 denotes a contradiction and fails the existing
advance-count check; it must never be interpreted as successful jumps.

Final all-component hardening received a separate numeric-only GPUv3 run:
9504roots/query counts bit-exact, eight actual jumps in the real packet,
control5996/repair0/invalid0/errors[]. No new timing was requested for v3;
do not relabel the predecessor v2 timing as a measurement of changed source.

Final source suite with the existing native Naga validator:2589tests,
2588PASS/0FAIL/1skip,53.321s. ROOT local receipt:
.air-agents/relief-range-initial-hardened-source-tests.log, process terminal0.
Focused tests also execute the manual runner with malformed references,
unsupported query budgets and explicit contradiction markers. Source assembly
and Naga results are separate from the actual GPU receipts above.

## Evidence And Next Gate

ROOT docs/evidence/planet-regression-isolation-2026-10-30/ holds raw
relief-range-probe-v1..v5 reports, jump-v1/v2 reports, error logs and input hashes.
Timing counts are isolated kernels, not game FPS or whole-frame acceptance.
The complete original browser/native/quality/performance goal remains open.

Next acceleration work must target expensive intervals DURING traversal, with
an actual composed v4 support policy and cost gating. A cheap initial empty-space
test alone does not address the measured tail. Hierarchical cell data/query
APIs exist, but GPU traversal, portable enclosure proof, adaptive traversal
cost, ordinary scene image/full-frame A/B and native admission are still absent.
Do not hide these gaps behind another CPU helper or source-assembly PASS.
