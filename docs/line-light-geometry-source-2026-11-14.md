# Line Emitter Geometry Source Capability

`createRaySceneWGSL` and `buildRayPassWGSL` accept optional boolean
`lineLightGeometry`. Default/true preserves canonical source. False removes only
the uniquely authenticated line-emitter intersection loop in traceSceneResult.
Irradiance, line-light shading, headlamp shadows and ordinary object queries are
unchanged. Drift, duplicate anchors and malformed flags reject.

RHI now accepts and propagates this capability through all five direct source
builder sites, the four transport families and optical parameters. It rejects
geometry-enabled frames before beginFrame allocation; the actual uniform writer
rechecks immediately before staging per-view data, including late compare packet
replacement. Truthy values reject consistently with uniform word97 packing.
Ordinary app/native activation remains absent; defaulttrue preserves rendering.
Rocket currently needs line lighting for
exhaust; disabling lineLighting is not an equivalent implementation.

Three focused CPU source tests pass, including assembled Direct/Glass function
equality and orbital/water combinations. A separate baseline check executes the
HEAD and modified scene factories and compares all four topology combinations:
default generated WGSL is identical. These are source checks, not Naga/GPU
compilation, image parity, startup improvement or FPS evidence. No GPU job ran
alongside the current ordinary Rocket compilation. Do not enable by default or
claim this explains the observed119second Direct preparation.

Follow-up13CPU source/option/admission/encoded-packet checks pass, plus four
browser stochastic-tick tests. The browser tick test's old drawView signature
was repaired without dropping its packet replacement/restoration assertions.
The same file's separate native source regex already fails against unchanged
Rust; it remains open and is not included in the four browser checks. This is
not a green whole suite, GPU compilation or native capability-parity claim.

Explicit local browser QA activation now exists only for Rocket with unique
`framePerf=1&omitLineLightGeometry=1` on loopback. Public hosts, other scenes,
missing or duplicate flags preserve geometry capability. One policy test and
the two existing local-emitter host tests pass. This is not a user-facing
setting, default activation, actual candidate GPU execution or performance result.
