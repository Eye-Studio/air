# Active Expand Workload Attribution

## Implementation

The previous continuation restored HTTPS but could not use Computer Use because
URL-policy inspection failed. No repeated UI attempt or security-setting change
was made. This turn added a tools-only alternative, not a product performance fix:

- `tools/prepare-native-query-counters.mjs` pins the active433945429byte frame712,
  validates the capture, invokes the EXISTING JS Expand counter transform, and
  writes an exclusive request. No second implementation of shader counter math.
- `native/src/bin/specular-replay/query_probe.rs` verifies the exact file/source/
  transformed-source hashes, original-body preservation, extent and completion.
- `native/src/bin/specular-replay.rs` adds `query-counters REQUEST NEW_DIRECTORY`.
  Original three-group pipelines remain unchanged; only diagnostic Expand gets
  group3/storage32bytes per full-target pixel. Adapter limits are checked before
  device creation. Tile order/dynamic offsets remain original. Clear once per
  repeat, read all records only after all tiles, retain raw before summarization.
- Four runs use original, instrumented, wrong-first-marker, instrumented-recovery.
  A post-pass four-byte clear affects only the marker, not the image. Native checks
  exactly one bad marker for that control. Each image is compared against the
  SAME Vulkan baseline, with role/baseline hash/result persisted in reports.
- `tools/inspect-native-query-counters.mjs` independently uses the existing JS
  summarizer on raw records. Requires all-zero reference, exactly first-marker
  failure, unchanged remaining control bytes and bit-identical counter recovery.
  It publishes summary plus two compressed original raw banks, exclusively and
  with exception rollback of only files created by the invocation.

## Actual GPU Result

RTX3060Ti/Vulkan, actual saved712SHA
`1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d`.
Full788x559/440492records,12tiles. Final native run exit0; all four Vulkan images
have SHA`fbbe4dc82b6651c2a6505519a9e0964e03731c509ed084bc7952a83d5ad1c3b4`.
Original/instrumented/control/recovery image equality is exact on THIS backend.
Positive/recovery raw records are identical; negative control changes only the
first marker. No saturation, missing completion or nonfinite output.

| Expand Counter | Total | Nonzero Pixels | Max |
| --- | ---: | ---: | ---: |
| Body calls | 282154 | 282154 | 1 |
| Global distance calls | 282154 | 282154 | 1 |
| Fine height samples | 4051816 | 282154 | 463 |
| Coarse height samples | 981599 | 87743 | 289 |
| Global march iterations | 4089768 | 282070 | 568 |
| Local OBB calls | 3668002 | 282154 | 13 |
| Orbital calls | 564308 | 282154 | 2 |

Tracked reviewed summary:
`docs/evidence/native-expand-query-712-summary-reviewed-20261105.json`.
Its `.query-1.bin.gz` and `.query-2.bin.gz` sidecars preserve original little-endian
records. Uncompressed hashes are62cd7378297bc85ce10e2d30385665f5c42b5534b18b19cf153e6097e24ea307
and394e9fe5cb3a3a652dc6304b50f547820c3cf0ebd2b6e1e4eae96de2122dc7da.
Both gzip banks were decompressed and checked against native stdout and summary.
Earlier unreviewed summary/archives are NOT promoted: review found Buffer.slice
aliasing could mutate the in-memory control before compression. Independent copy,
offset/non-mutation tests and regenerated reviewed archives fix that retention bug.
Original raw disk files were never changed by the inspector.

## Timing And Limits

A distinct uninstrumented `profile-stages` call on the same input observes
Expand10.73152/10.184704ms and Solar9.592832/9.219072ms of22.31664/21.416608ms.
Local lighting0.369ms. This directs attention to BOTH Expand and Solar, not Local
or deep actor BVH alone. Counts are not elapsed time or proof that one helper
dominates. Entries can reject immediately. See retained stage-cost JSON.

All Vulkan runs differ from captured Chrome by29784halfwords/29775pixels,
maxabs0.0009765625,nonfinite0. Uninstrumented profile process correctly exits1.
This is NOT cross-backend bit-exactness, browser counter execution, game FPS,
startup acceptance or an optimization A/B. No threshold waived. No engine shader,
scene default, security setting or public deployment changed. Final creation times
13.44/207.06/108.87/161.09/15.19ms and instrumented211.62ms are observations,
not cold-cache or Chrome compilation evidence.

## Review And Checks

One bounded read-only Codex reviewer found capture-digest/report persistence and
Buffer alias/publication issues. Fixed; final read reports no new actionable
findings. Worker ran no GPU work or edits; Cursor breaker remains unchanged.
Native offline55tests PASS, including actual712 request/source and digest checks;
build PASS. Focused JS source/counter tests17PASS, then inspector4PASS including
Buffer offsets, non-mutation, collisions, rollback and gzip fidelity. Full Node
suite3774PASS/65SKIP/0FAIL,108.339s, concurrency4. Optional fixture/validator
environment was not set for that full suite; actual712 admission ran in the
separate native fixture tests. No full game visual test.

## Next Action

Do not repeat inactive186, closed BVH/refit/queue/bounds trials or pay for another
counter capture. Reuse these independently inspectable records. Match this active
Expand execution against the existing terrain/root optimization decision ledger
before proposing a genuinely different method; preserve first-hit/material/HDR
and whole-frame cost gates. Solar still needs caller-specific attribution beyond
its root-only character queries. Browser acceptance and original goal remain open.
