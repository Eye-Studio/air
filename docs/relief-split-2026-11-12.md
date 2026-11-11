# Split GPU Relief Queries: Exactness And Initial Cost

## Implementation

OFF `shaders/webgpu/relief-query-stages.mjs` decomposes the qualified field
graph into radial,actor,parent,camera,compose dispatches. Four pipeline sources:
actor and camera share ONE point-stage pipeline and select their role using
distinct immutable16B uniform buffers/bind groups, not two queued writes to one
buffer. All arithmetic comes from the SAME existing WGSL modules. The QA library
export refactor preserves prior assembled shaders and immutable archive replay.
No browser/native renderer registration or production binding assignment.

Case96B retains original ray/time/four sidecar bases. Work96B stores the exact
80B AirReliefFieldBounds plus16B stage state. Radial initializes the whole row;
each dependent pass checks predecessor status/mask. Opaque rows skip parent and
camera, then compose altitude-actor. Ordinary rows require all stages. Compose
replaces unavailable results by all-invalid UNKNOWN; it never publishes partial
channels as a whole field. Five SEPARATE compute passes provide storage ordering.
Explicit shared layouts admit uniform496B, canonicalfield, hierarchy, cases,
work and role uniform. Same resources remain pinned through submission/readback.
Actual device storage-binding limit is checked before buffer uploads.

Final state audit: complete marker4; opaque(mask19,prior2); polynomial(mask31,
prior3); UNKNOWN may arise at radial/actor/parent/camera/polynomial with explicit
allowed masks. Every 80B bound/policy prefix must match the trusted monolith.
Host still owns data generation/view identity, packet/frame/sidecar agreement
and retirement. This QA has one frozen view. Repeated identical inputs cannot
prove that a whole batch was not omitted and old output reused; source dispatch
audit, first poisoned buffer and fresh timestamps strengthen but do not replace
a future epoch/view ticket and changing-input lifecycle test.

## Actual Execution

Dawn D3D12 / RTX3060Ti owner15620 terminal0/18.933s;11owned resources destroyed
(buffers plus timestamp query set), no shader/validation/device errors. Four
pipeline API preparation walls, serial and order/cache sensitive:

| Family | Preparation | WGSL Bytes |
| --- | ---: | ---: |
| Radial | 2672.134ms | 19365 |
| Shared Point | 8287.862ms | 27949 |
| Parent | 5520.245ms | 28377 |
| Composition | 1123.155ms | 16879 |

This replaces the single48.333s bounds-only preparation with four smaller
pipelines (sum17.603s,max8.288s) in this observation. It is NOT a controlled cold
cache A/B, universal speedup, one-second compilation acceptance or app startup.
No unchanged monolithic retry. Long preparation remains open.

Five batches (first plus4steady) each preserve all2461bound/state records:
821opaque,1094polynomial,546UNKNOWN. Stage masks19:821,23:273,31:1367; the latter
includes273late UNKNOWN, not just1094successful polynomials. No field tolerance
or quality was relaxed. Missing-camera actual GPU negative suppresses all1094
ordinary results to all-invalid UNKNOWN while preserving821opaque and546already
unknown. Offline review strengthened negative channel/state assertions beyond
the original writer's policy-only check; no old run was relabeled or rerun.

## Actual GPU Timestamps, NOT FPS

Timestamp-query supported. Ten raw u64 words/batch use begin/end writes for
each compute pass, then resolve/copy/readback. Nanoseconds convert by1e6 to ms.
Reader verifies all inter-stage ordering AND cross-batch freshness, not just
individual durations. Total spans radial begin through composition end, including
inter-pass gaps; it EXCLUDES subsequent copies/readback and all game rendering.
Submit/readback wall is separately recorded and must not be called GPU time.

First total11.534336ms. Four steady totals11.599872,12.582912,12.845056,11.4688ms
for the whole2461-query cohort. Representative phase ranges in those4samples:
radial1.049ms,actor3.801..5.112ms,parent2.949..3.015ms,camera2.032..3.146ms,
compose1.573..1.638ms. This is NOT evidence of adequate mass-ray throughput or
whole-frame100FPS. Four samples are not robust P95. GPU clocks, other workloads
and sustained warm performance were NOT sampled during the job; a later P8
observation does not establish execution clocks. Do not extrapolate a reliable
ordinary FPS or claim a hardware bottleneck from this alone. Without timestamps
the runner is correctness-only, not profiling accepted.

Archive `docs/evidence/relief-split-20261112`,114938B,
SHA256bc48fb1f55fa77387cbd0971f91bfdbb1b3484e51704c9ad29c535ec7b6e2e4d.
Raw phase WGSL/diagnostics,5work buffers/5timestamp buffers,missing-stage negative,
input,driver snapshots and owner/report retained. Independent reader rebuilds
shader/input/sidecar hashes against canonical field and whole-field reference.
19focused tests pass, including exact historical full-field/default-source replay,
phase-byte corruption, timestamp disorder/reuse and incomplete negative output.
Future writer saves work before assertions and uses strengthened timestamp/
negative helpers; original snapshot retains the actual earlier writer.

## Next Gate

No runtime promotion. Implement bounded GPU wavefront traversal/coverage on the
original273clipped rays with explicit generation/count/queue ownership and honest
UNKNOWN on budget/contact/unsupported cases. Profile its REAL adaptive workload,
including sustained telemetry/first-use boundaries, rather than multiplying this
unrepresentative mixed-span cohort into an FPS claim. If interval-query cost
dominates, use this qualified field oracle to validate a cheaper conservative
data-space/cell hierarchy; do not shave caps, suppress DEM or relax field gates.
Only then full-RHI images/cost, ordinary Rocket FPS, startup and platform parity.
Production and mobile355e83811 unchanged; broad goal ACTIVE/incomplete.

```text
node --test tests/relief-split-check.test.mjs tests/relief-split-evidence.test.mjs
node tools/relief-split-gpu.mjs <dawn-index.js> <new-output-directory>
```
