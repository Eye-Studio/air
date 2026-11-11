# Per-View Camera Solar Metadata Candidate

Isolated checkout `.air-agents/camera-solar-metadata-20261111`, commit890f909a5,
based on selected production c458166de. Default OFF. Not a deployed optimization
or FPS claim.

## Contract

`shaders/webgpu/camera-solar-metadata.mjs` preserves the exact camera-only
`opticalDepthToSun` expression and its original helper. A one-invocation GPU
producer computes the value once per view/frame, not once per sky pixel in
directPrepare. Other optical-depth queries and atmosphere transport are unchanged.
No temporal reuse, altered bias, visibility approximation or exposure change.

`rhi/webgpu-pro-pipelines.js` compiles producer/consumer within the same admitted
directPrepare job, avoiding nested admission. Producer inputs are scene UBO0,
terrain16 and relief18. Groups1/2 are empty; group3:0 stores16B. Consumer reads
the same resource as a separate-pass uniform at scene0:20. Standard storage
buffer limits remain unchanged. FrameUniforms stays496B, never expanded or used
as output. Explicit input/output aliases are rejected before bind-group creation.

`rhi/webgpu.js` allocates three distinct16B buffers for existing view slots,
retains them through scene/relief transactions and destroys them on both normal
disposal and construction failure. Every view clears the valid flag first;
unready producer leaves the original inline query active. Ready producer writes
vec4(OD,0,0,1) using the current view/generation. Bank-local WeakMaps retain exact
input ownership and cannot borrow a producer from another bank.

## Cost-Gated V3 Candidate

Implementation commit37bc6a0fc, codex/camera-solar-metadata. DefaultOFF.

Shared `engine/render/camera-solar-policy.mjs` uses the current packed496B F32
frame, not scene names or previous-frame estimates. Atmosphere must be active;
finite normalized camera/body radial and Sun vectors must satisfy abs(mu)<.1.
This is ONLY a cost domain, matching the existing grazing atmosphere budget,
NOT a visibility or lighting approximation. Other views clear metadata and use
the unchanged inline query; no demand/producer GPU passes are encoded there.
APIversion3 requires the explicit shared policy. Disposed/paused banks now fail
before queue writes even on the cost-off path. The vertex/geometry/field/optical
math and shader bindings do not change; native activation remains absent.

Root QA requires AIR_ROCKET_CAMERA_SOLAR_COST=1 and forbids the long protocol
for this admission. Independent verifier reconstructs cost eligibility from
packed input components, checks actual flags, and rejects any added GPU passes
on disabled views. Legacy v1/v2 cannot masquerade as v3 fallback flag0.

Owner15584 terminal0,373.658s: all72HDR/final cohorts exact, all12delivered images
exact,18disabled/6empty/12cached candidate paths verified, no GPU errors. All12
median ratios<=1; Sun0ground2.818048->2.818048ms, horizon90.505216->75.366400ms,
sky30.932992->7.208960ms. Still NOT admitted: P95FAIL1.125 view-ground and
1.13125 Sun10horizon, both cost-disabled with NO new GPU passes. No deployment.

Candidate view-ground cohort5/frame3: atmosphere interval3.932160vs3.080192ms;
other recorded passes match. Sun10horizon cohort5/frame1: Trace8.323072vs5.636096ms,
plus atmosphere+.065536ms. These are interval observations, not proof of cause.
Canonical A/A cohorts0/3/4 also show median spreads>5% in four states, but do NOT
reproduce the two failed-state large tails. Small correlated samples cannot
establish external noise or waive the failed gates. Diagnostic recomputation
`analyzeCanonicalCohorts` NEVER changes the acceptance result.

Archive `docs/evidence/camera-solar-cost-20261111/capture.json.gz`,249,776B,
SHA2566c9ccc371968927e1e30d7f42b2d35bb9d8557bb0eff146f12754e4117d9094f,
pins five parents and exact renderer/helper sources. Beside it are raw control
analysis and initial/repaired test logs. Initial fullsuite had one old APIversion2
assertion; updating that explicit contract to3 yields3684total/3602PASS/82skip/
0fail54.285s. Old raw archives/source identities and performance failures remain.

Stop adding metadata/cost variants or retrying unchanged short captures. The
existing isolated sky-zero-admission draft has a simpler unqualified alternative:
move camera Sun OD after disk/glare coefficients and skip it ONLY when both are
exact F32 zero. It adds no resource/pass/cache. Preserve its dirty5e5feb23b
checkout and review against current selected source in isolation. No draft GPU
qualification, activation or startup fix exists; still qualify actual image/HDR,
timing and historical-source boundaries, not a threshold-based source cutoff.

## Primary-Miss V2 Candidate

Implementation commit1dce27f86 on codex/camera-solar-metadata, defaultOFF.

Shared API version2 adds `program.demand` without changing16B allocation or
FrameUniforms. Storage fields are OD:f32, demand:atomic<u32>, reserved:f32,
valid:f32; later uniform reads the same allocation only in separate passes.
`cameraSolarDemandMain` reads current primary `gbufHit0.w < 0`, exactly matching
Direct's loadPrimaryHit().t predicate. Current proPixelCoord applies view bounds
and eye offset. Both barriers are unconditional, including partial workgroups;
8x8 workgroup-local OR emits at most one global atomic per sky tile.

Frame-targets now encodes demand and producer in the Direct branch, after Trace
and before Direct transport. Per-view metadata is still zeroed first. Producer
returns before any optical-depth query on demand0, writes OD0/valid2; positive
demand uses the unchanged camera query, clears reserved demand and writes valid1.
Consumer accepts only valid1; valid0/2 always falls back to original math. Thus
an unforeseen camera-sky call on a hit surface remains correct, not stale-cache
admitted. Groups rebuild on hit0 replacement as well as bank/generation changes.

33focused shader/mock/Naga tests PASS, plus actual recorded v4 Direct consumer,
producer and demand Naga validation. Selector now admits only three additional
standard atomic builtins and still rejects misspelled/unresolved calls. Independent
read-only review found no GPU correctness defect; this is not execution acceptance.

Root QA requires explicit AIR_ROCKET_CAMERA_SOLAR_DEMAND=1 with the prior full
solar/frame-pair flags. It records a distinct cameraSolarPrimaryDemand marker;
valid2 cannot be accepted as legacy v1 evidence. Canonical omits BOTH added GPU
passes, avoiding an artificially slowed control. Corresponding canonical pass
timestamps are unwritten/inadmissible and explicitly tagged; whole-frame
timestamps remain the cost gate. Verifier requires actual cached and skipped
candidate paths, finite raw HDR/images, no stale reserved fields and unchanged
delivered settings/field. No previous-frame flag or camera-angle heuristic.

Initial full-suite run3672total/3572PASS/18FAIL/82skip:17extracted VM fixtures
omitted cameraSolarBuffers, and one BMNG fixture lacked the permanent tile
junction. Existing tile assets were mounted without download; BMNG5/5PASS.
Four fixture files now include the missing contexts and assert actual16B
retirement/retry and per-view relief commit/rollback ownership;29/29PASS.
Fresh full suite3675total/3593PASS/82skip/0fail54.198s. No cleanup assertion
removed; mounted BMNG remains a local asset junction, not new downloaded data.
Initial and repaired full-suite logs are retained as gzip files beside the v2
capture archive; the initial18failures are not erased by the repaired run.

GPU session22294 is TERMINAL0, owner19492,377.821s. Independent verifier:
all72HDR/final cohorts exact, all12delivered state images exact,12actual empty
candidate paths(valid2),24actual cached paths(valid1), no errors. Sun0ground
2.818048->2.818048ms and Sun-5ground likewise: eager regression is eliminated.
Sun0sky31.260672->7.208960ms; Sun0horizon88.342528->78.053376ms.

NOT admitted: view-horizon noon median11.075584->11.468800ms remains within5%,
but P95ratio1.224719FAIL. Candidate cohort2 measured frame1 has unchanged Trace
8.650752ms vsusual~5.18; canonical cohort4 warm frame0 has Trace9.043968ms.
These do NOT prove noise, an unrelated cause, or harmless transition cost.
Do not waive this failure, promote or repeat the same9sample fixture unchanged.

Raw v2 archive `docs/evidence/camera-solar-demand-20261111/capture.json.gz`,
256,340B SHA2560f3603d414f26d3873edc77e8fad3db4141fa90660a5f438a9d62270585faf49,
pins four prior CAS parents and exact loaded renderer/helper sources. The
independent-analysis.json result is retained with original execution reports.

An explicit QA-only schema2 is prepared, NOT executed: every one of all12states
uses the same ABBAAB order,8warm+32measured per cohort,96measured per role. Same5%
median/P95 and image/HDR gates; all warm and measured timings retained. Reviewer
warns this is a DIFFERENT steady-state population (P95 now fifth-largest vs
maximum), cannot overturn schema1 or qualify transition/worst-frame behavior.
Correlated cohorts preclude independent-frame confidence claims. No further
posthoc warmup/sample adjustment, individual-frame dropping or automatic retries.
Any use needs a predeclared stationarity/transition criterion; passing longer
steady-state diagnostics alone is NOT permission to publish the failed candidate.

## Eager V1 Qualification

Actual owner6756 finished terminal0 in509.390s. Independent raw verifier and
archive test confirm all72stored HDR/final-image cohorts exact; all12ordinary
state images also equal the delivered reference. Producer metadata is current
and finite, with OD5836.411/35204.109/280383.594/-1 across solar states.
NO GPU/validation errors. This proves this frozen direct-camera substitution,
not ordinary browser/native acceptance.

Full-frame ABBAAB performance FAILS the existing all-state median/P95<=1.05 gate:

| State | Canonical Median ms | Candidate Median ms | Result |
| --- | ---: | ---: | --- |
| Sun0 ground | 2.818048 | 6.160384 | FAIL2.186x |
| Sun0 horizon | 88.473600 | 77.660160 | PASS0.878x |
| Sun0 sky | 30.867456 | 7.208960 | PASS0.234x |
| Sun-5 ground | 2.818048 | 3.145728 | FAIL1.116x |
| Sun10 ground | 25.559040 | 25.559040 | P95FAIL1.080x |

Do not deploy/retry this unchanged eager producer. Candidate metadata costs
~3.34ms at grazing Sun even when every primary pixel hits terrain and direct
never uses it. Actual captured directMain has one camera-sky call, guarded by
`hit.t < 0`; no hit-material consumer exists in this module. Next implement
same-frame GPU primary-miss demand after Trace and before Direct, not a camera
pitch heuristic, previous-frame cache or a lower-detail field. Keep per-eye
view bounds and generation ownership. Prove the empty-demand path skips the
expensive optical-depth query, then requalify full-frame and startup costs.

Core preparation intervals were~210s here versus~140s in the prior run. Total
509s includes extra QA canonical compilation and is NOT ordinary startup or a
controlled compiler regression measurement. Do not claim this solves NVIDIA
startup; both current preparation times remain unacceptable.

Earlier canonical helper suppressed the whole compute pass, leaving its pass
timestamp slots unwritten/stale. Do NOT use canonical camera-solar per-pass
numbers. Whole-frame timestamps still measure actual frame start/end and retain
the failing regression. Future helper retains an empty timestamped pass but
suppresses dispatch;6mock tests pass. No unchanged GPU rerun to seek a pass.

Tracked archive (three pinned CAS parents):
`docs/evidence/camera-solar-metadata-20261111/capture.json.gz`,2,016,603B,
SHA2564d53e5159e0401a9f75978a2ff2f46384e6ef3606d66a3cefb81595ffbc56751.
Retains exact loaded helper, source files, raw HDR/RGBA/metadata, failed setup
owners and original execution reports. `tests/camera-solar-archive.test.mjs`
recomputes raw analyses and all three failed performance gates independently.

Twenty focused source/mock/Naga tests pass, including two-view isolation,
terrain generation/bank changes, clearing, unsupported modes, explicit aliases,
allocation/disposal and exact shader preparation. These are NOT executed-frame
or whole-engine acceptance. Native registration/host activation is not implemented.

Root `tools/helpers/camera-solar-rhi-pair.mjs` and the explicit
AIR_ROCKET_CAMERA_SOLAR flag in `tools/rocket-rhi-frame-gpu.mjs` compare actual
full frames. Both roles retain the delivered atmosphere budget; only the direct
camera query and per-view producer differ. Canonical control suppresses producer
dispatch and restores original directPrepare source. Six ABBAAB cohorts retain
raw final RGBA, actual512x320 rgba16float output and16B metadata (valid0/1).
Stored HDR and whole-frame median/P95 gates must pass before activation.
`tools/camera-solar-evidence.mjs` independently recomputes those gates from
retained raw bytes, checks metadata flags/reserved lanes and compares delivered
physical settings/terrain/final images. It does not trust reported analysis PASS.

Independent QA review found two helper-only ownership errors: later unrelated
scene groups could overwrite the metadata paired with an earlier atmosphere
target, and second-allocation failure could leak the first readback. Both fixed;
all6mock tests pass. Metadata and HDR now publish together at atmosphere pass end,
and both allocations have guarded cleanup. The host-fixed capture loaded
the earlier helper source (retained in its provenance); its single-view frame
does not contain the counterexample or allocation failure. Do not relabel that
capture as execution of the newer helper or omit its exact retained source.

First setup owner10108 failed before GPU because localhost is not the LAN-bound
point-service listener. LAN HTTPS192.168.2.80:4173 works; no server restart or
user-tab change. Second owner28676 failed in the diagnostic VM before producer
compilation: structuredClone was missing. The shared headless host now supplies
that standard browser global, covered by loader tests. Neither failure is a
performance result; both are retained separately from owner6756 above.

## Rejected Solar Witness Shortcut

`tools/solar-witness-audit-gpu.mjs` instruments retained finite-atmosphere solar
queries on a real v4 field and a512x8 horizon strip. It preserves field and
primary-root functions, uses exact biased ray origins and tests six distances.
Its engineering F32 margin is NOT a conservative interval certificate. Explicit
terrain atlas/payload geometry is excluded; terrain-only primary roots are not
a full closest-scene or browser GBuffer observation.

Owner24672 finished successfully in17.263s:35,759active rays all exhausted the
canonical1024steps; no weak or strong below-ground witness existed. Minimum
probed fields remain positive (~1.22..3.66m): nearly tangent rays stay above
terrain. Therefore this shortcut cannot eliminate these retained queries; do
not retry or promote it unchanged.9/9buffers released, validation popped,
queue completed, device destroyed, no errors.

Raw21file capture: `docs/evidence/solar-witness-audit-20261111/capture.json.gz`,
12,848,094B, SHA256
2f11b0315a7dc6382c0ec96d1d6772f66c38d150201873fc35f12ec6565254d7.
Includes actual field, frame, WGSL, source provenance, counts/rays/results,
compilation, owner and lifecycle. Candidate qualification is explicitly false.
