# Near-First Sector Traversal: Cost Rejected

## Decision And Method

CLOSED in this measured form, including the outgoing-only admission variant.
No RHI/default/native-game/public promotion or cold full-scene build. No stack,
packing/capacity/counter-stripping/threshold retry to rescue these results.

shaders/webgpu/planet-sector-nearest.mjs uses the existing immutable curved
bank: near-first DFS, <=6 sibling sorting,128-entry stack, closest-root pruning
across overlapping nodes. Leaves invoke UNMODIFIED canonical roots. UNKNOWN,
malformed data, overflow or work exhaustion discards partial best and falls
back to the WHOLE original query. No32-range collect/merge/sort, planar chord,
changed field/steps/tolerance/LOD. Source publication remains unaccepted.

outgoingOnly immediately selects canonical for dot(bodyRo,rd)<0, before bank
reads. This is cost-domain admission, not intersection tolerance. It was tested
after body-only coverage proved unrepresentative; both failures are retained.

## Actual Current-Source Evidence

tools/planet-sector-nearest-fixture.mjs pins CURRENT released dry single-v3
SpecularExpand3034546d99... with fusion/parent-elision/directional bounds, not
an old convenient baseline. Authentic frame75 capturee5cad61f gives3418body
rays(f31d227d) and5052ALLactive rays(d7d0a937,913sky/4139surface). Matching
uniformse081e2ef and logical packet43e48174 are independently pinned; existing
field input adds64zero bytes(13691c93). Reuse it, do not duplicate12MB packets.
These are global-root calls, NOT final masked-body/full scene/image/FPS replay.

Actual RTX3060Ti/Vulkan617.42, paired same-device16AB/BA samples,8dispatches:

| Population / Admission | Original ms | Candidate ms | Ratio | Root Word Differences |
| --- | ---: | ---: | ---: | ---: |
|3418body / all|.083290|.749010|8.9928|512|
|5052active / all|1.409852|1.741884|1.23551|801|
|5052active / outgoing|1.428704|1.748576|1.22389|0|

All5052 cases preserve3947hits/1105misses. Whole traversal max distance change
1.95915m/residual .04998849m is not a geometry/first-root acceptance. Outgoing
is root-bit exact but22.39%slower:32809nodes,9114root queries,3948canonical
fallbacks,1104NONFALLBACK query rows. Whole-all120537nodes/10726queries/no
fallback. Actual completion/errors0 for all three runs. No performance fix.
Different populations/SIMT divergence mean timing subtraction is NOT an additive
per-category breakdown or whole-Expand attribution. Body-only was inadequate.

Uncontrolled creation observations: initial original722.2ms/nearest18918.1ms;
outgoing20798ms versus cached original42.8ms. No matched cold-start win claimed.
No further hierarchy tuning, whole-scene compile or default rollout justified.

## Validation And Retention

docs/evidence/planet-sector-nearest-2026-11-03 stores exact fixture JSON, raw
reports, UUID/input/executable/report-hash sidecars, analyses, small ray inputs
and current-source gzip. Planetary bank/payload/uniform regenerate from existing
authenticated source files. Omitted fixture generated, NOT GPU-executed; unit
omission checks are not actual negative-control evidence. No such claim.

Locke implemented source/tests and reviewed coordinator fixture. Review caught
aggregate sourcePath false-positive and unpinned canonical SHA; fixed row-wise
nonfallback query witnesses and exact released-source hash.28focused tests PASS
including Naga helper variants and old cover/range regressions. Both actual
baseline/candidate production-derived modules also passed Naga separately.
No full web/native rebuild claimed for this rejected unregistered source.
Worker CLOSED after review; no live GPU/test/child process. Publicc11360f41
unchanged; full original performance/platform/game/world goal remains active.

Reproduction uses tool modes generate/run/verify with optional -outgoing, args
existing-captured-input,ray-inputs-all,current-source.wgsl,output and absolute
executor or actual run-UUID report. Prefer retained evidence; do not retime
unchanged rejected methods to seek a better number.

Next architectural question (NOT implemented/accepted): isolate the UNMODIFIED
canonical body query from giant SpecularExpand and retain original other-object
competition. This is not another hierarchy or LOD approximation. It requires
shared source/bounded scratch/storage-limit/actual HDR/moving/whole-cost gates.
