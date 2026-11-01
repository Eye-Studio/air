# Canonical Field / Curved Cover GPU Gate

## Result: Containment PASS, Overall Quality FAIL

Fresh final GPU data: all3475roots from the CURRENT canonical field are retained
by the body-fixed curved candidate hierarchy.11point-blend/3421point-interior/
43point-outside rows execute. However,27geographic synthetic rows violate the
frozen residual gate; maximum absolute field residual1.4521484375m. Overall
verifier returns FAIL/exit1, not acceptance. No scene/default/native/RHI/public
selection changed. No FPS claim or production performance improvement.

The residual gate is exactly `abs(field) <= max(0.15, root * 3e-6)`, NOT a
universal0.15m threshold. These rays are approximately20m long, so0.15 applies.
All3418captured and22point-boundary rows meet that gate. Failures occur in27of
35unique geographic seeds evaluated far from the captured camera frame. This
does NOT prove an exact cause; planetary-scale f32 inputs are a concern, not a
confirmed diagnosis. Do not raise tolerances, omit failed rows or call overall
quality accepted because candidate containment passes.

## Implementation

`tools/planet-sector-field-gpu-fixture.mjs` owns bounded captured source bytes,
validates the recorded original shader hash, exact logical v3packet length,
64zero binding-padding bytes, uniform/leaves sizes and current source schema.
It cooks complete source enclosures and375node/282sector cover. Shared bank/
iterator code is the b3ee064c implementation; bank camera is zero in body-fixed
coordinates. Shader ray origin is reconstructed from the canonical camera-up,
radius/height and original local ray. This does NOT certify a camera-relative
RHI bank or erase planet-scale f32 coordinate error.

`installCurrentReliefModule` removes historical copies of all same-name current
functions/types/constants/storage, then appends the COMPLETE current module.
Missing NEW helpers are included rather than silently skipped. Exact current
module SHA256 and final shader hash are recorded. Test covers absent helper,
type and constant drift. Historical helpers `globalReliefPointLocalTrace` and
`globalReliefTraceSample` differ and are replaced. Current field, normal and
distance-root implementations are not modified by this probe.

Each row computes a canonical normal/root, calls the whole-cover iterator, and
requires at least one real candidate containing the root, noUNKNOWN, bounded
visits and valid producer completion. Full point/fine height is recovered from
`globalReliefRadialAltitude(rootPos) - globalReliefField(rootPos)`, NOT merely
the parent sample `globalReliefSampleHeight`. Convex point weights must cover
interior, blend and outside. Marker-complete omitted query must fail numerics.

Final corpus:3418authentic captured positions +35unique pole/seam/global seeds
+22local point-boundary coordinates. Synthetic seeds are projected onto the
UNCHANGED field before a20m outward-normal offset/downward ray; starting at
the bare ellipsoid placed some seeds underground and was invalid for this gate.
Projection is probe-input preparation, not a renderer/solver modification.

## Execution And Provenance

`tools/gpu-fixture-execution.mjs` is a shared exact-byte runner: current inputs
must match, absolute executor hash pinned pre/post, ONE bounded child with a
UUID-fresh report, input hashes rechecked after completion, report-hash receipt.
Verification requires that receipt and exact regenerated current inputs before
numeric validation. Records prevent accidental stale/arm substitution; they
are not hostile-tampering attestation.

Actual RTX3060Ti Vulkan driver617.42 final source:

- v3-positive:3475completion records/errors0, pipeline creation5238.1594ms.
  ContainmentPASS, canonicalResidualFAIL27/max1.4521484375m, overallFAIL.
- v4-omitted:3475completion records/errors0, creation3544.3583ms, verifier
  REJECTS `Curved hierarchy excluded canonical field root at row 0` as required.

These are full field-query PROBE pipelines, not full Solar/ordinary startup,
dispatch timing, image/HDR or FPS. No unchanged warm pipeline rerun.

Failed historical evidence is retained: first positive used underground synthetic
seeds; v2-positive projected seeds but retained a name-intersection module
closure and triple geographic duplicates; v2-omitted invalid bind-group layout
because the unused bank binding was pruned, with no successful execution receipt.
v3-omitted kept a real bank load, completed and rejected numerically, but preceded
the final full-current-module/unique-geography revision. None of these is the
final accepted gate. Final positive WGSL5.238s and overallqualityFAIL remain open.

Independent Codex reviewer Kierkegaard identified the closure and duplicate-seed
issues. Final source installs the complete module and uses35unique seeds. Review
also clarified the tolerance formula/body-fixed scope. No paid Cursor retry.
Follow-up source review confirmed both findings addressed, without independently
reexecuting the GPU evidence. Worker closed. Targeted3PASS; final full3442tests:
3409PASS33skip0fail96.4977756s, concurrency4. Raw full-final-tests.log is final;
earlier full-tests.log predates the full-module/unique-geography repair.

All actual immutable source inputs are archived once under
`docs/evidence/planet-sector-field-gpu-2026-11-01/captured-input`; source receipts
and recorded shader remain historical artifacts, not current executable policy.
Git deduplicates identical copied binary blobs across the execution directories.
Source packet checksum is recorded independently from the upstream recording
hash; no claim that upstream hash authenticates a different binary.

```text
node --test tests/planet-sector-field-gpu.test.mjs
node tools/planet-sector-field-gpu-fixture.mjs verify docs/evidence/planet-sector-field-gpu-2026-11-01/captured-input docs/evidence/planet-sector-field-gpu-2026-11-01/v3-positive docs/evidence/planet-sector-field-gpu-2026-11-01/v3-positive/run-1cc2814a-c838-434f-ae2c-7a3953a48e00.json
```

Expected exit1, JSON includes candidateContainmentPASS/canonicalResidualFAIL.
Do not redispatch unchanged probes to obtain a green report. `generate`, `run`
and their `-omitted` forms are available only for materially changed inputs/
source; CLI run takes the absolute executor path, verify takes the returned
UUID report. Actual executor SHA256 remains
4944ce59dc24777524b02197dab56d5d006c02df24571e562095b0770cba0e83.

## Next

Keep baseline residual failures separate from an acceleration regression.
Investigate their ray/field coordinate precision without claiming a diagnosis;
do not turn them into an excuse for another unrelated rendering rewrite.
The next actual acceleration gate must compare an ORIGINAL-root range consumer
against the unmodified baseline, including these retained failures, masks,
normals and all leaf ranges. Source-owned binding16/cohort lifetime, v4/data
transitions, camera-relative precision, HDR/movement/fullGPU/startup/native/
production remain open. No source-bank GPU admission is granted here.
