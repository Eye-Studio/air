# Explicit Water Flow Upload Admission

## Implementation

Selected browser sources now expose explicit waterFlow:false RHI/scene-buffer
admission. Legacy scenes retain128bytes at binding17 even when the optional
flow codec is registered. With waterFlow:true, capture the shared codec once
and allocate fixed FLOW_WATER_CAPACITY_BYTES1048768bytes. No per-frame grow,
handle replacement, extra binding or mandatory1MiB allocation in the Lab.

rhi/webgpu-scene-buffers.js rejects an undeclared waterFlowSurface instead of
silently ignoring it. Pack/validate the complete body+flow packet BEFORE frame
mutation or any scene queue writes. Oversized/malformed flow fails atomically.
Disable flow by writing the32-float body header with slot2=0: old tail bytes can
remain allocated but no longer have authority. Return to legacy analytic waves,
not invisible stale flow.

env/browser/water-secondary.mjs registers the same pure
engine/water/flow-water-packet.mjs and flow-surface-packet.mjs codec used by the
new cross-language fixture. Do not import the entire experimental lake/terrain
bootstrap to gain this small capability. Captured optional API cannot change
buffer capacity after creation.

The ordinary clean source still has an older water shader. waterFlow:true
therefore requires the loaded shader graph's canRenderWaterFlow() capability,
not just a registered data codec. Primary ray-water.js exposes that method
only when its flow generator is registered. The old clean graph rejects the
option; the integrated graph admits it. No false claim that old shaders consume
an extended packet. No WGSL arithmetic or default scene effect changed here.

## Shared Contract And Evidence

Base water ABI remains32floats; flow offset at slot2 is32, optional tail is
16headerfloats+4*N, max65536nodes. Tailv3 preserves originally dry cells and
physical depth as logarithmic data. This is a single-valued surface field,
NOT particle glass-liquid, breaking crests, spray or an entire ocean solver.

- New water-flow-upload-contract4tests PASS: real shared tail encoder, actual
  selected uploader with captured writes, stable capacity/handle, legacy128B,
  disable authority, atomic rejection and legacy shader admission. Mock GPU,
  not actual upload/readback/image evidence.
- Existing scene-buffer identity/refit/wetness tests5PASS unchanged.
- Clean full1104tests/1103PASS/1skip, buildPASS3.5s:
  .air-agents/water-flow-clean-tests-20261017.log and
  water-flow-clean-build-20261017.log.
- tools/water-flow-packet-fixture.mjs invokes actual shared base and tail encoders.
  Native gfx::scene_buffers::tests::water_accepts_actual_shared_js_packets invokes
  it with Node and feeds all5JSON float32 packets to actual validate_water_packet:
  disabled,legacy,flow,dry+sub-f32depth,flow-cleared. Capacity agreement and4negative
  truncated/disabled-flow controls PASS. Default-Jolt+XR scoped test build26.67s.
  .air-agents/shared-water-flow-native-20261017.log. This is cross-language
  validation, not a runtime JS dependency added to the packaged Windows game.
- Actual integrated shader-capability check: false before registration, true
  after registration, emitted flow WGSL present. Old clean graph remains gated.
- Final mixedv16 tree43a9b733de0fdda2a766afd7615014a19279a05a: fullNode
  1089PASS/19FAIL. Source snapshot includes native test/fixture and current
  shared-buffer cache assertions. Historicalv14/v15 archives not modified.
- Exactv16 full default-Jolt+XR native329PASS/24ignored,24.83s, including the
  real JS encoder fixture invocation.364pins/0stale; primary HEAD/index unchanged.
  candidate-native-tests.log. Native GPU tests in that suite are not water-flow
  optical image acceptance.

## Open Gates

No ordinary Lake flow producer/UI toggle was enabled. Its existing analytic
32-float waves are unchanged. New routing is a tested prerequisite for that
integration, NOT delivery of requested storm, transparency, shoreline breaking
or native/browser water visual parity. Existing shaders, physics, optical
transport and known19mixed failures still need reconciliation.

No browser restart or new FPS/image acceptance this turn. Existing HTTPS QA
server65778/tab1570323004 remains onv14 Lab; do not describe it asv16.
No paid delegation/retry for this bounded host-contract task. Native validation
test belongs to primary/integrated source, not older clean native code. Clean
checkpoint contains browser host support/shared codec/fixture only. Deployment
and main promotion are separate gates.
