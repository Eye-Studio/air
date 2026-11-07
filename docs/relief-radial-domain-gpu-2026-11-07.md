# GPU Correlated Radial Envelope

## Implementation

QA only. `tools/relief-radial-domain-stage.mjs` extends the unchanged default
world-domain factory; `relief-radial-domain-wgsl.mjs` computes correlated radial
intervals from world origin/direction/T. The 32B uniform encoded by
`relief-radial-world-frame.mjs` contains camera XYZ/height and body XYZ/radius.
No CPU up vector, radial bounds, per-ray height table or observed values are
uploaded. GPU normalization, quadratic extrema, operation rounding/FTZ and
stable numerator/denominator correction are enclosed using existing qaD math.
Output is 64B: prior 48B prefix plus radial lo/hi/status/zero padding. Projection
and radial failure are independent; mismatched source/world radius disables
radial only. Frame values remain data, not shader source/cache keys.

## Actual Hardware Evidence

Guarded standalone Dawn 0.6.2 D3D12, NVIDIA RTX 3060 Ti, driver32.0.16.2114.
Owned child30300 exited0; wrapper11.5753964s, no GPU/cleanup errors. No counter,
clock, TDR, Defender or trust changes. Wrapper6GiB/120s/256MiB caps retained.

2292 records: 2284 radial-supported, 8 invalid/fallback; 10668 retained actual
radial observations checked, zero escapes. Prior position/projection prefix is
byte-identical. Repeat exact; camera-height+128 affects all2284 accepted radial
pairs without changing prefix. Grid-X+64 leaves radial unchanged. Radius+1
mismatch falls back for every radial record, preserving prefix. Zero direction,
omitted dispatch and untouched tails pass. World-Y+16 cases are retained.

`tools/probe-relief-radial-domain.mjs` composes GPU radial/projection with prior
CPU source/finite-parent bounds. Normal1054/1140 supported terrain rows;
21positive intervals, zero positive original-root points/containing intervals.
5029/5334 supported observations per group, zero radial/height/field/weight
violations. Canonical12ray/4192loop/4204event replay:1066positive events,
zero outside/unsafe/field escapes. Same coverage as prior CPU-radial model.
Changed-Y16 has1049positive intervals and4positive ORIGINAL-root-parameter
points, not roots of changed rays. Safety and nonvacuity gates both pass.

Artifacts: `docs/evidence/relief-radial-domain-gpu-20261107/`,15GPU artifacts,
raw report SHA256
`a005858199db79fcc04cc459a852524b788fac06ff7b8297c0dd37dd194cf38a`.
Guard receipt retains generic `relief-world-domain` diagnostic; report explicitly
records radialMode=true and actual extended stage. Original raw report scope
text predates the corrected radial-specific description; no evidence rewritten.

Reproduce retained CPU revalidation:
`node --test --test-concurrency=1 tests/relief-radial-domain-readback.test.mjs`

Combined focused suite:47passed/0failed/0skipped, including wrapper AST tests,
radial packet/stage/readback and prior world stage/readback/field gates.
`node native/tools/validate-pro-passes.mjs` succeeds (assembly only). No new
ordinary GPU pipeline, full npm suite, native/Metal build or visual/FPS claim.
Independent integration review found two evidence-gate gaps, repaired before
commit: radial safety/nonzero coverage now enforced independently of mixed-field
support; prefix compaction validates all64B tail lanes for every control run.

Hardware reproduction uses existing `native/tools/profile-dawn-sky.ps1` with
`-Standalone -ReliefWorldDomain -WorldRadial`, same pinned capture/rays/query
fixtures as docs/relief-world-domain-gpu-2026-11-07.md and a fresh output path.

## Limits And Next Gate

Pipeline creation took7601.1687ms host wall time. This is not GPU time, a cold
compile measurement or an acceptable production startup claim. Do not activate
this large interval-arithmetic QA pipeline in the game. Numeric source review
found no additional underbounds, but is not exhaustive or a portable arbitrary
reassociation certificate. CPU source/parent support remains; this is not full
GPU field evaluation, skipping, first-root/image acceptance or FPS improvement.

Next use the proven bounds in an amortized domain traversal with canonical
fallback/source-cell range lookup. Require actual whole-component A/B/A cost,
same roots/image and compile/startup budget before ordinary activation. Never
replace the game with CPU per-ray tables, all-level per-sample scans, reduced
terrain detail, iteration cuts or a changed success definition. No deploy here.
