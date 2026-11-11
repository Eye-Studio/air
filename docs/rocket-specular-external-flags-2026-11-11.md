# External Specular Shadow Flags

Historical v1 failure. The [portable v2 successor](rocket-specular-portable-flags-2026-11-11.md)
removes a guarded unused scene binding and actually passes on enabled limit8.

Default OFF; isolated candidate, not a fix qualification for browser Rocket3FPS.
Isolated host commit `790605e0d` on `codex/specular-local-shadow-queries`.
Supersedes the inline576B implementation as a research candidate only. Original
[V5 evidence](rocket-specular-shadow-batch-2026-11-11.md) remains immutable.

## Resource And Cache Contract

`shaders/webgpu/ray-specular-shadow-batch-builder.js::getResourceContract`
declares canonical384B records plus45f32 flags/record in a separate180B arena.
Only Query and Local Lighting use group2/binding2: respectively read_write/read.
Prepare/Expand/Solar/Compose WGSL is byte-identical to the canonical compact
graph, including Prepare's original continuation.pad copy. Their original
group2 layouts and actual cached pipeline objects are reused. Only Query and
Local need new pipelines; this is tested through the real Pro factory/cache.

The isolated `rhi/webgpu-pro-pipelines.js` uses stage-specific layouts;
`rhi/webgpu-glass-transport.js` owns one auxiliary buffer per transport, shared
tile-major with immutable per-view parameters. Auxiliary configuration is copied
and validated before allocation; size obeys actual storage/buffer limits.
Buffer creation failure releases scratch; idempotent disposal releases flags.
Existing owners without auxiliaryStorage retain their original two bindings.
At256x256 capacity:24MiB records+11.25MiB flags, not actual VRAM consumption.

Query writes `flags[record*45+emitter*5+sample]`, Local reads exactly that lane.
Six stages, dynamicZ emitterCount*5, zero demand omits Query; absent-character
analytic bypass precedes flag loads. Exact negative eligibility/NaN semantics,
origins, character/planet phase order and canonical lighting math are preserved.

## Verification

Initial builder+host+streamed compatibility:21tests PASS/0skip, including Naga for all
six modules both with/without line capability. Actual source/cache test verifies
four unchanged pipeline object identities, two new pipelines and correct access
types. Generic owner test verifies stage-only extra binding, detached options,
allocation bounds and destruction. Log:
`.air-agents/specular-external-focused-20261111.log`.
After the admission guard:22focused tests PASS/0skip. Full isolated suite:
3663total,3583PASS,80environment skips,0FAIL,53.7826323s. No frontend build or
native compilation was performed for this inactive research-only candidate.
Root focused verification:52PASS/0skip/0fail, including original retained
captures and the newly retained failed layout run. Compressed logs and hashes:
`docs/evidence/rocket-specular-shadow-query-20261111/external-checks.json`.

The real device run FAILED layout validation, before candidate frames. Owner25992
terminal1/no deadline,293.6713006s. Scene group0 already reserves seven storage
buffers; records+flags require nine, while the ordinary device enables eight.
The physical adapter advertises16, but adapter capability is NOT enabled device
capability. This is a portability defect in the candidate, not proof of a faster
renderer or an explanation for the user's original3FPS. The source-only tests
missed this hardware limit. All124tracked resources were destroyed, zero live;
logical peak928355980B is not VRAM. User tabs were untouched.

The failed `external-v6-layout-rejected` CAS case retains original sources,
GPU error messages, reference views and cleanup. No ten-state candidate cohort
exists. Follow-up host guard computes scene storage slots+2 and rejects an
insufficient device BEFORE creating layouts/compiling shaders. Tests model a
nine-slot device explicitly and independently reject an eight-slot device before
any GPU mutation. The QA harness also rejects a device request lacking explicit
>=9 admission before creating the physical device; it does not raise limits.

New records explicitly carry
`external-f32-v1/384+180` and the actual resource descriptor in settings/report;
the verifier requires two384B scratch buffers and exactly one180B-per-record
flag arena. Old448/576B captures cannot qualify this layout by relabeling it.
No all-state performance result, runtime acceptance or production promotion.
Do not rerun this unchanged configuration. A portable design must free/merge a
binding without disturbing canonical stages, OR explicitly qualify a separate
higher-limit feature tier with honest unsupported-device handling. Simply
increasing test/mock limits cannot qualify either path. Ordinary code stays OFF.

## Limits

Frozen offscreen authoring workload is not ordinary browser FPS, live streaming,
physics or native/mobile/XR coverage. Positive occlusion/query-lane witnesses and
character-present GPU coverage remain necessary before broader promotion. Keep
all ten median AND P95 <=1.05 gates; unchanged unrelated passes do not justify
waiving a full-frame tail failure. No repeated unchanged run to seek a pass.
