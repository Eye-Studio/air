# Primary Point: Same-Encoder GBuffer Comparison

## Method And Source

Continues5f84ac5d on codex/primary-point-clean-port-20261103.
No new WGSL module or algorithm. Actual production Trace first consumes the
writer's texture; the diagnostic copies all four GBuffer planes and seed.
It clears GBuffer outputs independently to -65504, clears seed to UNKNOWN,
runs the SAME Trace pipeline's canonical fallback and copies all five again.
The canonical GBuffer remains for downstream shading in that diagnostic frame.

This is NOT an independent original-pipeline execution oracle, final HDR
comparison, first-crossing certificate or performance measurement.
Existing default-false source identity checks remain separate evidence.

Implementation:
- engine/render/primary-gbuffer-pair.mjs: pure bounded f32/f16/padded-row metrics,
  per-word equality, depth/normal differences, flags/sphere IDs and hit masks.
  Reports raw metrics, not a retroactively selected universal PASS tolerance.
- rhi/primary-point-comparison.mjs: manual one-shot owner,10 poisoned readbacks,
  <=524288pixels/64MiB, independent after-clear seed witness, validation scope,
  submit-before-map, timeout, sibling drain and close/abort.
- rhi/primary-point-seed-resource.mjs: COPY_SRC and a guarded borrowed texture
  getter during its matching encoder. No root/writer/qualification math change.
  This is the one deliberate derivative of the previously byte-pinned donor;
  its updated normalized SHA is pinned by the core tests.
- rhi/webgpu.js/frame-targets: opt-in-only binding/copy access, after-Trace hook,
  existing dispatch pipeline, preflight and explicit partial-frame discard.
- env/browser/primary-point-seed-qa.mjs: explicit compare button, no automatic
  captures. No additional GPU allocation or dispatch when comparison is idle.
- tools/stage-primary-point-port.mjs: named immutable slots can coexist without
  overwriting an earlier diagnostic build or normal local entrypoints.

Independent Dirac analyzer/owner implementation tests and read-only review
found a P2: budget rejection could escape drawView with an active encoder.
Fixed: request preflights identical padded budgets; pre-encode failure preserves
normal rendering. A partial encode discards encoder/frame and aborts every
frame owner, even if an earlier cleanup throws. Actual extracted host functions
are exercised by tests/primary-point-comparison-host.test.mjs.

## Executed GPU Results

Same Chrome4/tab1570324723, same existing trusted HTTPS4173, no new tab/server.
Ordinary Earth with actual retained v3 Copernicus+ETOPO source and photo atlas,
geographic camera22.96/.05. All captures788x559=440492pixels, AAphase0.
Each pair uses the same uniforms, source buffers, frame and encoder.
The seed-after-clear witness is UNKNOWN at all440492pixels in EVERY capture.

| Capture | Positive GPU seeds | Depth max, m | Normal max, degrees | Hit/miss or categorical mismatches | Stored words |
| --- | ---: | ---: | ---: | ---: | --- |
| Control, disabled1500m | 0 | 0 | acos roundoff only | 0 | All four planes exact |
| Enabled1500m | 440492 | .095703125 | .00398616218 | 0 | Not exact |
| Moved500m | 440492 | .0584716796875 | .00038027063 | 0 | Not exact |
| Unsupported150m | 0 | 0 | acos roundoff only | 0 | All four planes exact |

Raw records: docs/evidence/primary-point-pair-2026-11-03/
control.json, accelerated.json, moved-500m.json, near-150m.json.
Enabled1500m color maxima <=.000732421875; moved500m <=.0013427734375.
Material/flag/sphere plane2 and UV plane3 remain bitexact in both enabled cases.
No hit/miss differences or invalid normals; console-errors.json is empty.

The150m DATUM-height case returns very long canonical distances (e.g.10.9Mm),
consistent with a camera below retained terrain. It proves safe unsupported
fallback identity, NOT accepted above-surface clearance or near-ground quality.
Do not reinterpret this as a physically valid walking-camera view.
The other two compare distances are differences relative to the old root,
not error against an independently certified geometric surface.

## Build And Review Gates

Executed browser artifact BEFORE final admission/discard repair:
appc015d86665/character39a78d2451/stylesbe87a848e6, build113.6s,
donor5f84ac5d dirty, immutable slot /tests/primary-point-compare-20261103/.
This is the actual numeric evidence artifact. Do not claim the later bundle
was executed merely because the success-path shader source is unchanged.

Final source: full2986total/2978PASS/8skip/0fail60.384s, explicit Naga.
Final build151.2s appd4612710ab/character7ece3c01cc/stylesbe87a848e6.
AssemblyPASS, nativeofflinecheckPASS0.36s/52warnings; no native diagnostics port.
Final lifecycle repair:20focused host/owner casesPASS, independent reviewer
confirmed the P2 repair. Final-source browser fault-injection remains open.
Worker completed/closed. Cursor provider breaker unchanged/no paid retry.

## Decision

Keep default/public OFF. New evidence replaces speculative CPU-only admission
claims, but is NOT a universal quality acceptance or a demonstrated FPS gain.
No new unchanged4km timing, public game deployment or main merge.
Remaining: independent geometric/first-crossing accuracy, grazing/partial/blend/
all five AA/rebase/continuous movement, final HDR/optics, useful matched whole
cost and native integration. Primary acceleration alone cannot resolve the
dominant secondary transport and atmosphere cost found in the preceding receipt.
Exited diagnostic scene, errors[], restored public GROUND menu in the SAME tab.
Full original platform/game/world/water/LOD/framegen goal remains ACTIVE.
