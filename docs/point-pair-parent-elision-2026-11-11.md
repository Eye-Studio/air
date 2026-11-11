# Opaque Actor Parent Elision For Point Pairs

## Frozen Protocol

The existing parent-elision transform is single-point v3 only. Add an explicit
OFF v3/v4-parent1 transform for globalReliefField: sample actor once, and when
its weight is exactly1 return radial altitude minus actor height before parent
or camera evaluation. Actor sample weight1 lies inside actor support, where
camera contribution is masked out. All other original expressions and camera
fallback must remain unchanged and source-pinned. No root/cap/bound change.

This claim requires validated finite packets and GPU qualification; algebraic
cancellation alone is not enough. On the original496B UBO/full v4 field and
retained rays plus active actor/camera controls, compare every32B output to both
a fresh original pipeline AND prior authenticated raw outputs (12,305records).

Timings MUST use a separate field-only entrypoint. The rich8component output
entry forces parent/camera evaluation even after early return and therefore is
invalid for measuring this optimization. Initialize rich outputs for equality,
then time only field writes on the SAME input buffers/UBO/field. Candidate and
baseline have distinct same-sized output buffers and auto layouts, not one
literally identical pipeline. Retain raw nanosecond timestamps, all48row labels,
original/candidate WGSL, builder, fixture/driver and diagnostics.

GPU policy: ABBAAB,8passes/cohort,16dispatches/pass,16warm dispatches per role;
24measurements per role. Standard median and nearest-rank P95. Require median
candidate<=0.9baseline and P95<=1.05baseline, plus bit-exact every32B record.
No cap/quality/geometry changes, no browser manipulation, serialized owned GPU
process. A failure stays OFF; no unchanged rerun seeking a pass.

This is component scalar-field cost, NOT actual terrain traversal, atmosphere
image/RHI frame cost, startup, native/mobile parity or a production fix. Those
remain separate mandatory acceptance gates before any default change.

## Result

Builder is explicit OFF, source-pinned to globalReliefField0x59e9b086 and the
v3/v4-parent1 cohort. Prior single-point transform is untouched. Seven source
tests cover only-target edits, complete fallback/camera term, one sample call,
markers, duplicates, comments and forged ranges; no automatic registration.

Scalar owner25580 terminated1/1.463s: every12,305x32B record remains exact against
the retained reference and paired pipeline. Median AND P95 both8.192us baseline
and candidate; material10%median gate FAILS. Raw timestamps are very coarse at
this workload. Preserve this failure; it is not waived by later query results.
Ten owned resources released, no GPU errors. Qualification and field-only timing
use different entrypoints; final records combine the timed field word with seven
qualification-produced component words.

## Query Follow-Up Protocol

The first field-only timing experiment is retained even if its cost gate fails.
An actual-query follow-up is a DIFFERENT workload, not an unchanged retry:
273captured calls of intersectGlobalReliefDistance, with original min/maxT,
UBO/field, result and full128B record comparisons. It retains iteration limits,
retries and trace values, not just identical final capped misses.

Transform the original plain field with the pinned builder, then replace ONLY
the corresponding field in the frozen instrumented query source, retaining its
field-call counter. All other instrumented functions remain byte-identical.
Both roles share the same actual ray/UBO/field buffers, with private output and
record buffers. Timing uses the same ABBAAB/16dispatch policy and10%median/5%P95
gates. Original capped results remain NOT a completed-visibility oracle.

## Query Result

Owner12152 terminated0/6.780s onRTX3060Ti/Dawn D3D12. All273result values and
ALL393216record bytes are exact, including2799unpublished poison slots. All273
queries still reach1024iterations; root/cap behavior did not improve. The actual
query workload median changes2.654208->1.720320ms (-35.19%), P95 changes
3.153920->1.761280ms (-44.16%). Each measurement aggregates16dispatches, giving
median total42.467328->27.525120ms, unlike the unresolved tiny scalar timing.
Eleven caller-owned buffers plus three helper-owned timing resources released;
no GPU errors. Input buffers are physically shared but output/record buffers and
pipeline layouts differ by role. Baseline/candidate pipeline API walls were
1.482/2.745s, not a startup improvement or shader-compile-only measurement.

Archive docs/evidence/point-pair-elision-20261111 is600344compressed bytes,
SHA256 4814f8fb297a480a30fae413b78cebfe5214af48684c7e79b70019ba15c8fd45.
It retains both scalar FAILURE and query SUCCESS, source/helpers, all outputs,
raw timestamps and rows. Separate pinned upstream a1f9e060 and cd6938b8 provide
field/UBO/rays and rich field controls; no embedded parents here. Raw verifier
reconstructs complete shaders and allinputs/records/timing statistics. Tests
reject record changes hidden by identical final misses, source drift, timestamp
damage and relabeling failed cost as passed. Reproduce:
`node --test tests/point-pair-parent-elision.test.mjs tests/point-pair-elision-evidence.test.mjs`.

Query report originally omitted upstream input hashes and capacity metadata.
External fixtures and saved upload code identify intended bytes/capacity; this
is not an independently read-back full GPU field. Future driver now captures
those hashes/capacity before execution; no rerun or retroactive metadata claim.
Historical driver SHA5687a798 pins the actual run; future metadata-only source
diff is explicitly not part of its receipt.

Component gain does NOT waive scalar failure or the still-open full-atmosphere
HDR, multi-view/Sun-state full-RHI median/P95, startup, browser FPS and native
gates. No renderer default or production deployment changed. Next complete
frame/image qualification, then selectively publish only if those gates pass.
