# Outward Component Relief Guard

## Current Attribution

Existing stage instrumentation, not a new renderer, measured the current clean
c3d894d9 private runtime /appbeb6e994db, fixed Earth788x559/FOV70, strict
single-point-v3 and manually enabled canonical aerial field. Input preparation
SHA7cf7e0d0ed6c9b82ef73c77ff1d88b7a1076e7a178b519aae9c96d5fb8921084;
source/revision3 and tracked uniform contract stable, no timestamp truncation.
240 submitted frames/last120 timestamps: whole40.828928ms; SpecularPrepare
.655360, Expand7.864320, Lighting.327680, SolarLighting11.927552, Compose.393216ms.
These split passes provide attribution, not ordinary grouped-pass FPS or a new
speedup. Other buffers/textures/refits remain untracked/workloadCertified=false.
Scene retired normally before subsequent diagnostics, currentnull/errors0.

The suggested nearest-object cap was rechecked against the already CLOSED
`nearest-body-hit-2026-10-30.md`; no repeated implementation or trial occurred.
The main target is now the measured Solar stage, not another generic Expand cap.

## New Method

`shaders/webgpu/relief-outward-components.mjs` is a pure EXPERIMENTAL WGSL source
transform, imported only by tools/tests. It does NOT change ordinary renderers,
capability defaults, quality settings, packets, resources, physics or native.
It preserves the entire existing solver after one optional global-MISS guard.
The canonical root and twelve named field/projection dependencies are pinned;
the fixed captured fixture also checks34 canonical function bodies byte-exact.

Ideal-arithmetic reasoning differs from the CLOSED local one-sided step trial:
if parent and point component fields stay positive, their convex blend stays
positive even when its blend derivative is steep. For a straight outward ray,
radial directional cosine increases; parent/global-height gradient bounds can
therefore prove a positive field derivative. The guard requires both initial
component fields>1m and directional margins>.002, exceeding tolerance growth
for its admitted near-unit directions and minT. It is v3/parent1 only; v4 falls
back before attempting the proof. No root/normal approximation is substituted.

The raw point field need not be meaningful outside its source. Until radial
altitude clears the payload-wide maximum point height+2m, the guard requires
the complete clearance-distance ball inside ONE pure point core, with positive
point derivative. Above that altitude, later support exits/reentries cannot
introduce a point root because every bilinear point height is bounded by its
node maximum. Explicit terrain/masking/nearest selection is NOT skipped.

**Open prerequisites:** point/global gradient and min/max metadata must be from
the trusted producer-owned packet. Header validity alone does not prove them.
The pure-core reach and radial/projection correspondence currently use existing
empirical spherical/f32 padding, NOT a portable interval certificate. Independent
review found no ideal counterexample under those assumptions, but did not waive
them. No ordinary/native/public admission from these captured observations.

## Actual Captured GPU Evidence

Source AIRATM01 frame75 decoded SHA
e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820.
All tools rebuild from that complete pinned capture; no other worktree codec is
required. Sun-query origins use GPU `leaf.ro+leaf.rd*hit.t`, actual body-radial
2m bias, captured Sun direction and stored-normal incidence guard. Expand
control retains the original reflected origin/direction. Not authored cameras.

First component-only kernel: all3418 queries active/MISS/in point core; initial
parent+point fields>1 and both directional margins>.002 in every record.
Minima: parentField1.597198m, pointField1.997406m, parentMargin.004702628,
pointMargin.441722251. These are initial admission-potential measurements,
not whole-ray proof. Shader01c6f5bff1261d48f1b9d5e4cefedd1fd7594e05ea5c400c7c28bd9c2d6fde6e,
pipeline5777.7ms/errors0. An initial duplicate-entry-attribute compile failure
is retained, not hidden; the entry annotation seam was repaired and tested.

Paired original/guarded kernel
abf62fe2dfc115d97e4c57f442628e0479cf94df9fa4d45db03b45d318b28b08,
one pipeline15613.7ms/errors0, each arm/case41016finite output words and
41016NaN omitted-dispatch control words:

| Captured Rays | Root Changes | Positive Hits | Guard MISS | Trace Entries Before/After |
| --- | --- | --- | --- | --- |
| Sun3418 | 0 | 0 | 3418 | 48378 /0 |
| Expand3418 | 0 | 3418 | 0 | 11452 /11452 |

Trace-entry counts exclude the guard's own height reads and are NOT a speedup.
The positive Expand control detects an indiscriminate all-MISS shortcut.

## Uninstrumented Cost

Separate closure-pruned kernels remove counters and unused root arms. Actual
full output-buffer SHA equality was checked before timing, with omitted copies
remaining NaN. Eight ABBA rounds, sixteen dispatches/sample, sixteen GPU samples
per arm; durations below are milliseconds PER dispatch, not per16 batch.

| Component | Baseline Median/P95 | Candidate Median/P95 |
| --- | --- | --- |
| Sun3418 | .516096 /.638976 | .069632 /.073728 |
| Expand3418 | .555008 /.808960 | .512000 /.836608 |

Sun median ratio.134921 (~7.41x faster) is a positive isolated-component result,
NOT a 7x game/Solar-stage speedup. Expand clocks/load varied strongly during its
samples (.8ms down to.17ms), so do NOT claim an Expand speedup from its medians;
P95 ratio1.03418. Device clocks are not locked and external load is unverified.
Creation5164/5641.6ms is cache/order-uncontrolled, not a startup claim.

Executed cost HTML is frozen as `executed-cost.html` beside the raw reports and
both uninstrumented WGSL files. Subsequent independent review fixed rejected
error-scope cleanup and bounded maps/queue/compilation/device-loss waits in the
CURRENT test harness only. Six mocked lifecycle controls pass. That hardening
did not change shaders/inputs/dispatch/ABBA; it was NOT GPU-rerun or retroactively
claimed as the executed HTML. Fetch/adapter acquisition remain outside its
deadline wrapper. All diagnostic devices/resources retired, tab returned Menu.

## Reproduction And Next Gate

Evidence: `docs/evidence/outward-components-2026-11-01/`. Raw packets/rays/settings
can be rebuilt byte-exact from the original capture and fixture hash descriptors;
the large relief packet is not duplicated. Existing local HTTPS4173 only.

```text
node tools/captured-sun-component-fixture.mjs stage <capture.gz> <served-dir>
node tools/captured-outward-guard-fixture.mjs stage <capture.gz> <served-dir>
node tools/captured-outward-guard-fixture.mjs analyze <capture.gz> <numeric-fixture.json> <gpu.json>
node tools/captured-outward-guard-fixture.mjs analyze-cost <capture.gz> <cost-fixture.json> <cost.json>
```

Focused actual-capture tests6PASS/no skips before lifecycle hardening; new
mocked lifecycle6PASS, ordinary assembly/name validation PASS. Final bounded
broad suite3045tests/3015PASS/30skip/0fail/85.429s. No release npm/native runtime
claim. No build/test/native/GPU compiler remains live after completion.

Completed numeric/component-cost gate; no unchanged trial rerun. Next: protect
the geometric/metadata prerequisites, test adversarial/v4/grazing cases, then
install one explicit QA Solar-only capability and measure complete shader
creation, same-frame HDR and WHOLE frame cost with fallback. Do not wire into
every transport/root caller merely because the microkernel won.
Source composition needs explicit work: current single-point and directional
builders pin the unmodified root, while this transform pins unmodified field
wrappers. Naively applying it before/after those builders fails their guards.
Do not weaken pins, bypass source-bank ownership or silently combine flags.
Public remains1b5f3774, full original goal ACTIVE.
