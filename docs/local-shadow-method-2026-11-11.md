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
