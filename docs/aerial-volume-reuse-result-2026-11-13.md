# Actual aerial reuse: five captured frames

Diagnostic source c2721a700; protocol aerial-volume-reuse-protocol-2026-11-13.md.
Owned GPU child3216 exited0 in318390.485ms, no deadline expiration or GPU errors.
All five actual-frame captures passed binary hashes, dimensions, written-output
checks and node invariants. Independent Codex CPU replay agrees with every
saved analysis. No browser tabs or running local release were changed.

| State | Eligible pixels | Reused | Mask disagreement | Demanded nodes |
| --- | ---: | ---: | ---: | ---: |
| view-ground | 163840 | 163840 | 0 | 3812 |
| view-horizon | 81556 | 77289 | 4267 | 4243 |
| sun-0-ground | 163840 | 163840 | 0 | 3812 |
| sun-0-horizon | 81556 | 74807 | 6749 | 4243 |
| sun--5-horizon | 81556 | 81271 | 285 | 4243 |

Every demanded node was valid. Each field has22869 logical nodes; all skipped
nodes have zero validity. All other fallback reasons have zero counts. Horizon
has82284 pixels outside primary scope, including sky owned by Direct. Fractions
of eligible pixels reused are100%,94.768%,100%,91.725%,99.651%, respectively.

This rules out missing demand coverage, stale skipped nodes and widespread
lookup invalidity in these five frames. Remaining attribution targets are the
retained producer integrations and mask-disagreement fallback regions. Do not
remove fallback: matching sampled masks is not an interpolation error bound.
Counts cannot apportion GPU time, prove image identity, or establish browser FPS.
The previous cost rejection remains unchanged; nothing is promoted or deployed.

Implementation: shaders/webgpu/aerial-volume-diagnostic.mjs instruments the real
resolve without changing its original color write, fallback or eligibility.
tools/helpers/aerial-volume-snapshot.mjs copies real resources at pass boundaries;
tools/helpers/aerial-volume-snapshot-analysis.mjs validates and counts them.
Focused tests:4shader/Naga,8snapshot,2analysis,1runner-flag test passed.

Evidence: docs/evidence/aerial-volume-reuse-20261113/capture.zip,
13597869bytes, SHA256
ba106f55f22c79a388b4f436c94424235b7f288be406401a61270fa789f7a627.
Archive contains source receipts, all binary snapshots, metadata, analyses and
terminal owner receipt. Actual data are under aerial-reuse-diagnostic-20261113/probe.
Fresh ZIP extraction CPU replay independently reproduced all five saved analyses.
Cursor air_docs job aerial-reuse-docs-20261113-93948def completed84.61s,
one allowed manual file, zero scope violations,6public-doc tests passed.
Coordinator retained the existing algorithm description and integrated the
reviewed result as a separate paragraph with clearer Russian wording.
Open limits: native/Metal parity, moving-camera quality, ordinary browser3FPS,
inactive-state fenced tails and original broad goal acceptance.
