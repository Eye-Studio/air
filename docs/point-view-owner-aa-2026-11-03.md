# Point Source Ownership And AA Envelope

Successor to `point-view-qualification-2026-11-03.md`. Previous turn PROGRESS:
whole-view continuous prefix and actual AA0 GPU containment/source brackets.
This closes the missing reusable CPU source owner and five-phase ray envelope,
NOT ordinary RHI integration or final performance/native parity.

## One Source Index, Bounded Views

`preparePointViewSource` in `engine/terrain/point-view-qualification.mjs` owns
one copied point-height array, one block index and one frame template per
immutable generation. Combined typed-storage budget is checked before the
large allocations. Actual513x513 retained payload:1052676height +196608index
+128template =1249412bytes, excluding ordinary JS object overhead.
The full-source height query is cached once, not scanned on each view.

`createView` reuses that index and owns only new frame/camera coefficients.
Frame anchor xyz may rebase; all other frame words must match the immutable
source template. Default3active-view cap, explicit retirement and idempotent
source/view close bound retained work. Source close invalidates and releases
all active models. One-shot convenience API still exists, but must NOT be used
to rebuild the source every animation frame.

`prepareView` derives its camera from the exact quantized124f32 submitted
coefficients, builds a deeply frozen plan, and brands it to its source owner.
`matchesPrepared` rejects foreign owners (even the same generation string),
closed/retired views, changed source generation/frame/projection/body/camera/
Y-sign or undeclared AA phase. Matching uses the actual uploaded f32 values,
not unrepresentable double differences: e.g.6371000+.125 uploads unchanged.
This is CPU eligibility bookkeeping, NOT a substitute for RHI buffer/source
publication checks or queue-fenced GPU resource retirement.

Tests replace12translated-camera/changing-FOV views while the source index
build count remains1; caller source-buffer detachment/template mutation cannot
alter owned results. Failure/capacity paths retire view slots. Index generation
and ready-plan publication remain separate from renderer acceptance.

## AA Without Disabling It

`engine/terrain/primary-ray-envelope.mjs` is the one camera-envelope definition;
the old module imports/re-exports it instead of maintaining a second formula.
Declared `coveragePhases` are unique integer0..4, include the selected phase,
and union the exact production quarter-pixel offsets. Nonzero phases require
an exact framebuffer Y sign. The shared Pro camera retains its base canvas Y
flip; the sign controls the coverage offset, as in `proScreenUv`. Native Pro
uses this same flipped compute convention; the legacy fragment rewrite is NOT
evidence that active native Pro drops the flip. No legacy/native app parity claim.
Stereo remains unsupported by this candidate's admission API, not silently
treated as mono. Default[0] preserves old diagnostic behavior.

Bounded planning records an owned phase list. One plan covering0..4 can match
each actual phase without erasing jitter or requalifying identical phase inputs.
Independent Codex Ramanujan implemented the envelope and6tests on disjoint new
files; completed/closed. Coordinator reviewed and removed the duplicated old
implementation. Randomized independent scalar tests cover all phases/both signs.

## Actual GPU Evidence

Reused headless Vulkan executor, no new window/server/browser/native game.
RTX3060Ti/NVIDIA617.42. `tools/point-view-qualification-fixture.mjs --aa` uses the
actual shared coverage-offset WGSL and camera-ray function, exact captured
uniforms and a phase-union plan. It dispatches each788x559pixel in ALL5phases.
Actual positive:34414completedgroups,2202460rays,0violations/0unmatched.
Completed omitted-leaf control: same34414markers/nativePASS,551600unmatched;
the independent verifier correctly rejects it. Query counters have exact
last-partial-group counts and unconditional barriers. No warm performance retry.

Evidence under `docs/evidence/point-view-owner-aa-2026-11-03/` preserves plans,
fixtures/uniforms, receipts/raw reports/analyses. Reproduce into a NEW directory:

```text
node tools/point-view-qualification-fixture.mjs generate <new-dir> --aa
gpu-buffer-fixture.exe <new-dir>/fixture.json <new-dir>/report.json
node tools/point-view-qualification-fixture.mjs verify <new-dir> <new-dir>/report.json --aa
```

The numerical gate proves actual GPU direction containment, not field-rounding
error bounds, nearest-hit images or frame time. GPU source-height root remains
the separately qualified kernel from the previous receipt. No new app/RHI
imports, pipeline flags or ordinary shader bank changes this turn.

## Verification And Next

10focused owner/envelope PASS. First owner test incorrectly expected a.125m
change in a6371km f32 radius to change uploaded bytes; corrected the test to
change an actual f32 value and added the unchanged-upload positive case. No
acceptance criterion was weakened. Full3850/3818PASS32skip0fail44.145s with
explicit Naga, exit0. Existing AA0/source-root regressions still pass.

NEXT is a real GPU/RHI consumer, not another unchanged ownership/AA replay.
A useful integration route is a small source-point seed writer replacing the
raster seed for admitted regions, writing the existing rgba32float seed target;
UNKNOWN pixels retain canonical Trace fallback. That can avoid modifying or
recompiling another giant full Trace variant, and preserve canonical local
terrain/mask/object competition. It needs an actual texture/storage capability,
matching source/frame/plan publication, per-view resources and queue retirement,
then real game image and changed-method whole-frame/startup measurements.
No such writer is implemented yet; pure-point field sample validity must be
explicit, never a fake zero-field on unsupported parent/blend data.

The CPU qualifier is currently JS and not a native runtime consumer. Preserve
the user's single-source requirement: do NOT add an independent divergent Rust
policy and call it parity. A genuinely shared core/portable preparation path is
still a platform gate before native/default promotion. Bounded camera-motion
reuse and stereo remain OPEN. Goal stays ACTIVE with all original requirements.
