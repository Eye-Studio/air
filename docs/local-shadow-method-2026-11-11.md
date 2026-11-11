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
