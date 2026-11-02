# Recorded Body-Hit Qualification

## Why This Changes The Next Action

The exact point-texture trial 7af1048c was cost-rejected. Its terrain-only
helper did not reproduce the recorded nearest body hits (up to 46.417 m
difference). Do not diagnose a game intersection bug or optimize that helper
as though it represented the whole actual caller.

The new entrypoint calls the ORIGINAL captured `intersectGravityBodyHit`
closure, including explicit local terrain binding 16 and footprint masking.
It does not install the current global-relief module into historical source.
It uses the 3418 shaded body records from the complete frame75 AIRATM01 capture,
with original ro/rd bits, no normal-offset replacement or renormalization.
This remains a body subquery, not a replay of other objects or full transport.

## Actual Vulkan Evidence

RTX 3060 Ti, NVIDIA 617.42, existing protected gpu-buffer-fixture executable.
Both original and omitted-local-terrain jobs completed all 3418 rows with
finite outputs, preserved expected-word identities, errors empty and fresh
execution receipts tying exact inputs, native executable and report hashes.

| Input | Root bit differences from recorded browser | Maximum t error |
| --- | ---: | ---: |
| Complete original bindings 0/16/18 | 2288 / 3418 | 0.0035400390625 m |
| Same source, binding16 replaced with zeros | 3418 / 3418 | 46.4166259765625 m |

The strict bit-equality qualification **FAILS** in the positive case; no
tolerance was added to turn it green. The small cross-execution differences
are not independently attributed to backend/compiler math, source pruning,
or original scene context. They are not proof of an ordinary renderer bug.
Final differential analysis compares the two valid native outputs directly:
3416 / 3418 root words change. `paired-analysis.json` is the sensitivity proof,
not merely each arm's disagreement with the recorded browser roots. Earlier
per-arm analysis files contain a superseded omissionDetected flag; the current
verifier reports null without a paired control. Omitted arm never overall PASS.
The material delta shows explicit local terrain affects these hits;
`isTerrain` alone cannot distinguish explicit from global terrain ownership.

Pipeline creation was 3965.0274 ms and 80.2748 ms in uncontrolled cache/order.
These are NOT execution timings, shader-startup improvements or game FPS.
No new performance optimization or production deployment occurred.

Evidence: `docs/evidence/recorded-body-hit-2026-11-02/`:
- positive/run-1f277108-448f-4d0e-a780-cd5e1b008e54.json
- omit-terrain/run-05df69a0-2dfd-4b71-b279-b2c818f05a49.json
- Per-arm fixture, reference, analysis and execution receipt.

Binary inputs are generated, ignored, and reproducible from the existing pinned
capture: `docs/evidence/planet-regression-isolation-2026-10-30/atmosphere-body-frame75.airatm.gz`
in the ROOT workspace. Decompressed capture SHA256:
e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820.
The existing AIRSLF01/AIRATM01 codecs and their original tests were imported
unchanged from the menu-route research workspace, not rewritten ad hoc.

```text
node --test tests/recorded-body-hit-fixture.test.mjs tests/solar-leaf-workload.test.mjs tests/atmosphere-workload.test.mjs
node tools/recorded-body-hit-fixture.mjs run <capture.airatm.gz> <new-directory> <absolute-gpu-buffer-fixture.exe>
node tools/recorded-body-hit-fixture.mjs run <capture.airatm.gz> <another-new-directory> <absolute-gpu-buffer-fixture.exe> omit-terrain
```

24 focused tests PASS (9 new verifier, 15 preserved codec/classification checks).
They cover completion/row/expected identity, finite output, raw u32 guards,
one-ULP rejection, and negative controls which can never pass overall.
Independent review found the initial single-arm sensitivity claim and missing
report envelope checks; both were corrected, with regression tests. Expected
oracle roots must also be finite and positive. These guards were added after
the GPU runs; preserved reports were reauthenticated against current generated
inputs/executable and then differentially compared without rerunning the GPU.
The immutable reference's old scope label says body-hit caller: this means the
helper itself, NOT the full `traceScene` caller/selection. No full suite/web build/native rebuild
or browser scene was run in this step. No production source was changed.

## Historical Boundary And Next Gate

Independent history audit found no verified same-device/view/settings fast/slow
browser Earth revision pair. October25 c651c8a0 has ordinary startup/movement,
not fast timings. Native September FPS and October Lake timings are not Earth
browser anchors. October26 5afe5c1a introduced opt-in global ray terrain;
October27 37590220 enabled it by default, 10a24095 added point transport and
09aaf7b5 extended point marching/local derivatives. These are source boundaries,
not a proven culprit. This agrees with the October30 audit; do not repeat
history searches as a new bisection result.

Next actual performance work must use the complete body caller, bindings and
same-backend reference, retain local terrain masks and original root equations.
Do not rerun the unchanged rejected point texture, header caches, planar mesh,
small-angle projection or deferred normals. No measured whole-frame fix yet.
