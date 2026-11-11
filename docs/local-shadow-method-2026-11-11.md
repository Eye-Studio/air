# Local Shadow Method Specialization

## Isolated Source Candidate

Candidate de60e1674 in `.air-agents/local-shadow-method-20261111`, based on
ee4672b6a. New `shaders/webgpu/local-shadow-method.js` explicitly exports
EngineLocalShadowMethod.classify/specialize; no registration, pass builder or
host default changed. This is not mobile355 integration or a published fix.

Selected canonical function blocks are retained verbatim; whole unselected
branches in headlampShadow/lineLightIrradiance are removed, then dependencies
pruned. No sampling reduction, formula change, binding/pass/ABI change. Keep
allowShadows and flags0.y dynamic. Exact canonical function/guard drift rejects.

Classification uses Math.fround to match uploaded FrameUBO flags0.z:

| F32 Method | Headlamp | Line |
| --- | --- | --- |
| less than0.5 | hard | single |
| 0.5 through1.5 | sampled4 | single |
| greater than1.5, less than2.5 | sampled4 | sampled3 |
| exactly2.5 | analytic | sampled3 |
| greater than2.5 through3 | analytic | analytic |

Finite input0..3 only. A host MUST key/cache the pipeline by classify.key and
MUST NOT activate it while uploaded uniform belongs to another bucket. A
requested setting and actually active setting must remain distinguishable
during asynchronous compilation. Do not round to integer quality or silently
keep an old specialized pipeline after settings change. Native metadata must
derive from the same policy rather than reimplement different thresholds.

## Checks And Limits

Coordinator reran11new CPU tests PASS. Worker additionally ran12existing split
tests (23total). CPU checks cover Direct/Specular dry/wet, strict/default source
behavior, dependency removal, boundary rounding and source-executed controls.
Coordinator Naga validated20complete Specular modules (dry/wet, headlamp/line,
methods0/.5/2/2.5/3). These are NOT GPU compilation, execution or FPS proof.

Analytic line modules shrink from72978 to32392B dry and76069 to32477B wet.
Analytic headlamp remains69881B dry/72972B wet. No timing win is yet measured.
Generic methods and source defaults are still available and unchanged.
Removing a world-query closure from the analytic line branch reflects the
pre-existing selected algorithm, not proof of terrain occlusion correctness.
Existing analytic line path's sphere/box/character visibility does not establish
positive mountain/terrain occlusion; keep that physical coverage gate open.

## Next Gate

Do not repeat the completed generic dry or failed generic wet compiles unchanged.
For a first method3 probe, specialize the existing combined local shader as
well as the split modules: the API supports both without needing extra passes.
Compare actual GPU results to immutable previous dry canonical outputs only
when ALL seeds/uniforms/geometry/layouts match; label an archived reference as
archived, not newly executed. This can avoid recompiling the100second baseline
merely to test a branch-only source change. No performance comparison is implied
by archived correctness data. Water has NO successful canonical execution
capture yet. For any necessary fresh baseline, retain its outputs immediately
after canonical compilation instead of losing them if a later variant stalls.
Actual source/profile/render/host/native gates remain required before shipping.

## Frozen Archived-Reference Probe

AIR_LOCAL_SHADOW_METHOD=3 in the existing compilation owner requires dry
execution. It compiles exactly ONE specialized COMBINED specularLighting shader,
without extra dispatches or compiling the old generic shader again. Reference
is immutable actual GPU owner16016 archivef312ec65 with pinnedb30d4b32 parent.
It is explicitly marked ARCHIVED, not newly executed or a matched cost baseline.

Reference adapter authenticates exact original WGSL, production contracts,
384B scratch layouts and seed, sphere/line bytes, zero-packet lengths/bits and
all496uniform bytes. Only the eight existing method3 controls are supported;
sampled/hard/2.5 cannot reuse them. Candidate/reference COMPLETE scratch must
be byte-exact and finite, inactive records untouched, positive clear/blocked
headlamp+line witnesses retained. No threshold or sample retuning. Actual live
candidate compilation time is an observation, not cold-cache/population FPS.
Six fixture/authentication/negative-control tests passed before the run;
complete combined analytic WGSL also passed Naga. No user browser mutation.

## Analytic Combined GPU Result

Owner13276 TERMINAL0/8423.6532ms, no deadline/validation/device errors.
Exactly one78034B shader0b1d1136e4bc22297caf76e30333d645e0df1a6f2db76d991352d4744ccba65b
compiled: module17.5679ms, pipeline6013.3946ms. No extra render dispatch and
NO generic canonical pipeline was compiled/submitted in this run. Earlier
generic100.624s is historical context, not a paired/cold-cache speedup estimate.

All8 analytic complete64record scratch outputs were byte-exact against the
authenticated previous GPU reference. Independent verifier reconstructs the
specialized source from authenticated original WGSL plus captured specializer,
checks inputs/layouts/uniforms and both light/shadow witnesses, and verifies
inactive/non-color/emissive/miss/unshaded behavior. All28 resources destroyed.
No sampled/hard/2.5, wet/Direct, real mesh/terrain occlusion, full-scene image,
whole-frame cost, native/Metal/mobile or end-to-end startup acceptance follows.

Archive56257B SHA-256
`9e3826abc0be5c49d0ec2cc884b6e0a3d11ad3d0f32f9209fcafb1bc7740fc09`
retains actual output/source/module/timing records and explicit archived-reference
identity through pinned b30d4b32/f312ec65 parents. Five focused authentication/
negative-control/raw-evidence tests PASS. Do not rerun this completed dry proof
unchanged. Default engine/runtime behavior is STILL unchanged, no deployment.

Next integrate the source choice into actual shared shader/pipeline ownership
with mandatory per-frame F32 bucket matching and safe asynchronous setting
changes, then verify Direct/wet and full-RHI scene cost/images before activation.
Prefer combined specialization here over extra emitter dispatches: the accepted
probe demonstrates a same-dispatch source alternative, not need for more passes.

## Direct Probe Protocol

The next dry Direct probe uses freshly compiled canonical and combined method3
sources on the same device, bindings and sixteen-byte scratch. Four seeded
G-buffer textures cover miss/ring guards, emission, character/gravity flags,
normals and material variations. All eight analytic controls require complete
scratch byte equality, finite values, untouched solarVisibility and guarded
records, plus positive clear/blocked headlamp and line witnesses. No threshold
retuning. Canonical outputs are saved before compiling the candidate so a later
driver stall cannot discard the baseline. This is kernel correctness and a
serial compilation observation, not whole-frame or cold-cache acceptance.

## Direct GPU Result

Owner29068 TERMINAL0/105546.809ms, RTX3060Ti/D3D12, no deadline or GPU errors.
Fresh canonical Direct83770B (2ed0bde5) pipeline96898.7162ms, specialized combined
80012B (e34c6936) pipeline6044.1419ms. Module19.3557/22.9152ms respectively.
Same device serial observation, not a cold-cache/population performance claim.
All8 complete64record Direct16B outputs byte-exact; solarVisibility and all
miss/ring guarded records untouched, positive headlamp/line shadow witnesses.
Canonical outputs retained before candidate compilation and match the later
canonical execution. Each execution released26resources (8scene buffers incl
UBO,10scene textures,5target textures,3tile/scratch/readback buffers).

Independent verifier checks source reconstruction, complete scratch, fixed
G-buffer/geometry/496B uniform recipes and retained baseline. Archive92375B
SHA70a897d903b52ef3373f094426b8530766e4e5f01b834e59f67da6c41aa2ba4a
at docs/evidence/local-shadow-method-direct-20261111. Raw archive tests include
negative candidate/uniform mutations. Still no wet/full-frame/native/browser
acceptance or app activation; do not rerun this completed Direct proof unchanged.

## Optional Host Integration Candidate

Pushed ce72912ec on codex/local-shadow-runtime (de60e1674 parent) registers the
same specializer in browser and native assembly loading, but keeps app/native
runtime defaults unchanged. Only combined Direct/Specular source changes before
cache lookup; unchanged passes and transport graphs are shared between method
banks. F32 method bucket joins cloud/relief bank identity. Requests prepare in
background; real beginFrame publishes complete target banks, holds active
uniform method while pending, resets optical history on publication, and keeps
stereo views stable. Cloud/relief context and new reflection demand are checked
again before publication. Cancellation drains started jobs, errors are explicit
and never automatically retried.17focused tests rerun PASS by coordinator;
mock lifecycle/source proof only, not full-RHI GPU image/cost or mobile proof.

## Wet Combined Probe Protocol

Use the unchanged full wet canonical93ef9d0c source,1024B records,64parents and
four leaves, status constants0..4. Compile canonical, immediately save all eight
analytic baseline controls, then compile only the combined method3 source.
No dry conversion/emitter splitting/extra passes. Require complete65536B output
equality, all inactive/non-color/leaf-status/path/weight fields preserved,
positive local light/shadow witnesses and no GPU errors. The dry archive cannot
serve as a wet reference.600s owner deadline remains; preserve any completed
baseline on timeout. Local-stage equality does not execute downstream Beer/sky
optics or qualify the complete lake scene.

## Wet Combined GPU Result

Owner25264 TERMINAL0/321471.2554ms. Fresh unchanged wet canonical84883B,
SHA93ef9d0c, module19.3547ms/pipeline304195.3832ms. Specialized combined81125B,
SHA4196f547f43fbcf8ce8511c8e9ade9d9c89347d6ec9fa28e2a655ff3e9e5dc4f,
module20.9826ms/pipeline12669.3368ms. Same-device serial observation, not cold
cache/population or whole-game startup acceptance. Prior600s generic split
failure remains retained; this run did NOT repeat that split graph.

All eight complete65536B outputs byte-exact. Four leaves,1/2parent ray counts,
inactive/miss/unshaded/emissive/status0..4 cases, path/weight/non-color bytes
and both positive light/sphere-shadow witnesses independently verified.
Canonical outputs retained before candidate compilation match later canonical
execution.28resources destroyed per execution, no validation/device errors.
Local-light stage only: downstream Beer/sky optics and full-water scene still
unqualified. Archive112071B SHAdc60ff1646280ad0197fe51bdbe15dbc4f51723374159979a1a8ffb24456ae9d
at docs/evidence/local-shadow-method-wet-20261111. No unchanged wet rerun.

Release preflight: selected c458 files match runtime parent, seven-file promotion
has no emitter-split dependency. Mobile355 is NOT in selected ancestry. Initial
method3 opt-in follows later requested settings, so a release must also qualify
other method buckets/runtime transitions or explicitly recreate legacy on exit;
do not pretend an initial value restricts the API. No production activation yet.
