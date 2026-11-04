# Geometry-Only Refit API: Cost Rejected

## Actual Implementation And Decision

Implemented a deliberate `createCharacterShadowGeometryBvh` /
`refitPositions(positions, modelMatrix)` API from one maintained refit body.
A constructor-owned immutable geometryOnly flag guarded UV validation/stores
and alias-only scratch. Generic factory/signature remained unchanged; calling
the generic method on a geometry packet rejected with an actionable error.
This is a DIFFERENT implementation from the prior stripped-source candidate.

Actual API component gate FAILED. It was NOT wired into the character host,
GPU refit, native game, settings or public renderer. Ordinary
`engine/character/shadow-bvh.mjs` was restored byte-for-byte; its Git diff is
empty. No pose/mesh/sample/ABI or real shadow was replaced.

Exact measured rejected source is archived at
`tools/candidates/character-shadow-geometry-api-rejected.mjs`, not imported by
ordinary runtime. The pre-API source is frozen verbatim in
`tools/fixtures/character-shadow-bvh-eade65b7.mjs`, normalized-LF SHA-256
`8e2750ddba4fb9c9f2df5fcb79fbc7c154e5556bec4fd054cff0723a20cb561c`.
The earlier stripped-source tests/benchmark now use that explicit oracle so
future production edits cannot silently change the measured baseline.

## Evidence

The same corrected authored benchmark gained an explicit `--api` mode. Five
actual FBX poses,65691vertices/94800triangles,60warmup+240alternating AB/BA pairs,
full geometry checks after every measured pair, no successful-check string
allocation. No third timing run or tuning sweep was performed.

Type7 median: canonical4.24700ms, API4.33290ms (-2.02% gain).
p95:6.03262 ->5.447215ms. Required >=5%median improvement/no-worse-p95 gate
FAILS despite p95 improvement. Do not quote the earlier stripped-source17.72%
as API or game gain. One timing run does not establish a permanent2%regression
or prove a specific JIT/branch/inline cause.

All592498000geometry-word checks passed. Coordinator independently recomputed
quantiles from240+240raw durations and verified the archived source hash equals
the exact measured source. Raw report:
`docs/evidence/character-shadow-geometry-api-20261105.json`.
The report's then-current maintained-API label is historical; that exact source
is now cost-rejected and isolated. Future CLI `--api` labels it rejected.

Before reversion,22focused tests passed against the actual implementation,
including the generic mutable-UV/output-alias cases and GPU topology plan.
Tesla independently implemented10geometry API tests: signed-zero/node/position
word equality, repeated poses/transforms, immutable topology snapshots,
rejection-before-publication, recovery and legacy misuse. After isolation those
same10tests pass against the archived rejected implementation. This is
correctness-only, not permission to publish the failed cost candidate.
Final complete Node suite after isolation:3413total,3358passed,55skipped,
0failed,57351.4328ms. No Cargo/GPU/browser/native execution or deployment was
needed: no ordinary runtime change remains. Diff check passed.

## Next Boundary

Constructor-flag API is CLOSED/COST_REJECT. No unchanged retry, shape/inline/
renaming/branch-placement rescue. The stripped-source CPU opportunity is not
disproved, but a future implementation needs a materially different maintained
specialization method and its own fixed cost gate. Static build-time generated
specialization would be distinct from runtime source injection/eval; it is NOT
implemented or accepted here. Keep generic mutation/alias contracts intact.
GPU/whole-frame/native/public acceptance remains open. Publicb6324d952 is
unchanged; the full project goal, enabled Earth GPU and startup targets remain
unachieved.
