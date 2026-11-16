# Normal-prefix consumer: cost rejected

This is isolated QA, not a shipped renderer optimization or an FPS result.
The preceding component evidence is in
`primary-normal-prefix-gpu-2026-11-16.md`.

The proposed consumer reconstructs current primary rays, gathers prefix
proposals on GPU, runs the existing radial/actor/parent/camera/compose stages,
then conditionally seeds the unchanged bounded root search after a positive
prefix. Missing or mismatched inputs must fall back to the original start.
The isolated consumer executed on NVIDIA RTX 3060 Ti. Owned child 28968
exited successfully in 37.095 seconds, without GPU validation errors.
All 19 prefixes admitted, but both baseline and candidate left all 19 roots
pending. Five negative controls reproduced the full baseline root state.

Aggregate steady median was 3.145728 ms baseline versus 3.538944 ms candidate
(+12.5%); steady P95 was 3.604480 versus 4.063232 ms (+12.727%). Inclusive
median/P95 and warm maximum also failed the fixed 5% gate. This candidate is
rejected for activation. Do not repeat this unchanged cohort for a better tail.

Independent worker replay confirmed exactly 1,024 steps per ray in both roles.
Candidate final cursors were 0.06494 to 234.31641 m further ahead (median
0.56006 m), but measured from each role's own start, 18/19 candidate searches
travelled less. Most of the head start dissipated; this is not improved
completion. Next work must address the actual root cost/completion mechanism,
not repeat this prefix component or count admission as success.

Raw timestamps, 80 output records, actual WGSL, controls and owner receipt are
in `evidence/normal-prefix-consumer-20261116.zip`, SHA-256
`6e0e933bf7eba876b4545c43549189d07803d5a41b604557ddc2e2ff02fa7367`.
Large field/hierarchy uploads are omitted from this compact archive; their
actual upload hashes are recorded in report.json and their authenticated
reconstruction is already tested by the preceding component fixture.

`tools/helpers/normal-prefix-consumer-summary.mjs` independently validates a
single cohort of 80 timing records: baseline and candidate each have 12 warm
and 28 measured samples. All required candidate passes must lie within the
timestamp bookends. Steady and inclusive median/P95 plus maximum warm time
must each remain within 5% of baseline. Quantiles use sorted floor-index
selection, not interpolation. Duplicate, missing, unknown-role, nonfinite and
nonpositive records are rejected.

The cost summary never grants quality or game-FPS acceptance. Root status and
value comparisons are separate. In particular, an exhausted bounded search
is pending, not a physical miss. A faster pending result cannot establish
complete surface visibility or ordinary-frame performance.

Verification so far:

- `node --test tests/normal-prefix-consumer-summary.test.mjs`: 4 tests passed.
- Consumer source suite: 6 tests passed, including Naga for seven modules.
- Evidence suite: 2 tests independently replay all timestamp pairs, immutable
  output records, pending statuses and full-state fallback controls.
- No default activation, build replacement, deployment or browser-tab change.
