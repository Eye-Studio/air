# Exact-Zero Sphere Visibility Candidate

## Scope And Method

Candidate-only, NOT enabled in production and NOT a continuous line-shadow fix.
`tools/line-sphere-reduction-candidate.mjs` extracts the current production
`sphereLineLightVisibilityAnalytic` from `ray-line-lights.js`. It inserts one
return after visibility multiplication, only for exact0. Other arithmetic and
iteration order remain identical. A second instrumentation-only edit counts
actual sphere-loop iterations in baseline and candidate. No new resource ABI,
material, shadow approximation or near-zero threshold is proposed.

For nondegenerate inputs with finite intermediate values and smoothstep edges,
later factors remain within[0,1], so once the product is exactly0, further
multiplication cannot restore visible light. Finite inputs alone do not prove
finite intermediates: extreme magnitudes can overflow/underflow. This candidate
does not establish safe production admission for every scene scale.
This preserves existing mathematics; it does not validate that the current
angular sphere model is physically correct. In particular, the behind-receiver
fixture preserves the current false occlusion behavior, not an accepted model.
Box and character algorithms are unchanged and untested by this candidate.

## GPU Evidence

Cursor worker line-sphere-zero-probe-20261016-9e8789a1 implemented only
`native/src/bin/line-sphere-reduction-probe.rs`: completed/exit0/184.926s,
one final result, no scope violation. Coordinator reviewed and integrated its
single file, then built the graphics-only standalone binary (not Jolt parity).
Probe accepts <=1MiB UTF8 WGSL, explicit Vulkan or DX12, fixed4096records,
one64group dispatch, validation-scope success before create-new output write.
It does not benchmark frame time or change production rendering.

Reproduction from the repository root, using a fresh evidence directory:

```text
cargo build --offline --no-default-features --manifest-path native/Cargo.toml --bin line-sphere-reduction-probe
node tools/line-sphere-reduction-candidate.mjs build .air-agents/<fresh-name>
node tools/line-sphere-reduction-candidate.mjs run .air-agents/<fresh-name> native/target/debug/line-sphere-reduction-probe.exe vulkan
node tools/line-sphere-reduction-candidate.mjs verify .air-agents/<fresh-name>
```

Final actual archives `.air-agents/line-sphere-zero-{vulkan,dx12}-20261016-v7`:
RTX3060Ti, explicit backend each, validation and dispatch exit0.4096cases each
retain exact baseline/candidate f32 visibility bits WITHIN each backend.
Backend outputs are not asserted bit-identical to each other.
Clear1597/zero1987/partial512; baseline65478 versus candidate46501 sphere tests,
18977avoided (28.98% for this fixture, NOT a frame-time/FPS reduction).
Counts0..32, blocker first/last/middle, clear, partial, inside receiver and beyond
emitter cases included. Verifier requires finite range, correct baseline count,
candidate count bounds and clear/blocked witnesses; empty readbacks fail.

Negative archive line-sphere-zero-negative-20261016-v7 changes exact0 to<=.01.
Actual Vulkan dispatch exits0 but verifier fails case114: baseline
0.008356778882443905 versus0. This rejects clipping faint partial visibility.
Earlier v1/v2 fixture failures exposed reserved WGSL `layout` and incorrect
stub counter type; v3 lacked partial witnesses and v4's partials were too weak
to expose the threshold mutation. They are retained and are NOT final acceptance.
No test tolerance or verifier requirement was relaxed to pass those fixtures.

Executable SHA256:
`1EEEDE5DA6A2FCE4BAAF422D746CDC479872D8A96619A5C8A42359EE4D853BF4`.
Vulkan output SHA256:
`8BCEF44D81E7213002F3A7F28623A09223BC9C11BDA0A0CAD49762CA789580DF`.
DX12 output SHA256:
`C60C1A0AC9E754A1470F9EF5CCEC162E0C7711B3C804C819F2540438AC037ABF`.
Fixture JSON pins current production file/body and generated WGSL hashes.
Independent Codex review found v5 did not bind output to its exact shader/run
and allowed impossible reductions in the last-blocker case. Repaired with a
bounded15s run command, executable/shader SHA pins before+after execution and
run.json binding backend/exit/outputSHA to the exact shader. Verification also
requires exact per-scenario loop counts. A rereview also found valid-backend
relabeling was not rejected. Added stdout SHA binding and verification against
the adapter's actual backend line. Fresh v7 actual runs pass both backends;
negative again fails114. Unit controls reject substituted output, shader/backend
drift and impossible last-blocker counts. This is accidental-drift protection,
not signed evidence against arbitrary rewriting of local manifests.
Focused final Node tests5PASS, webbuildPASS. Full JS4540PASS/0FAIL/48SKIP66.60s
before the last stdout-binding delta, then affected5tests pass again afterward.
Production WGSL has NOT changed.

## Remaining Gates

No full-scene candidate, image agreement, whole-frame performance, M4/Metal,
continuous character shadow, deployment or general spatial acceleration claim.
Loop divergence can offset removed arithmetic; test a real matched scene before
promotion. Production source promotion also needs current-source dependent GPU
evidence rather than blindly updating archived hashes. Full goal remains active.
