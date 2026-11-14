# Line Emitter Geometry Source Capability

`createRaySceneWGSL` and `buildRayPassWGSL` accept optional boolean
`lineLightGeometry`. Default/true preserves canonical source. False removes only
the uniquely authenticated line-emitter intersection loop in traceSceneResult.
Irradiance, line-light shading, headlamp shadows and ordinary object queries are
unchanged. Drift, duplicate anchors and malformed flags reject.

This is a source capability ONLY. It is not connected to RHI/app/native option
admission and is not active in ordinary rendering. Before activation every
pipeline builder must propagate it and the host must reject geometry-enabled
packets, including per-view overrides. Rocket currently needs line lighting for
exhaust; disabling lineLighting is not an equivalent implementation.

Three focused CPU source tests pass, including assembled Direct/Glass function
equality and orbital/water combinations. A separate baseline check executes the
HEAD and modified scene factories and compares all four topology combinations:
default generated WGSL is identical. These are source checks, not Naga/GPU
compilation, image parity, startup improvement or FPS evidence. No GPU job ran
alongside the current ordinary Rocket compilation. Do not enable by default or
claim this explains the observed119second Direct preparation.
