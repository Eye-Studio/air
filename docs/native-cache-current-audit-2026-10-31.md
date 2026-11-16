> Historical snapshot recovered on 2026-11-16 from commit `e16a5f7c1`.
> Runtime state, paths and measurements below describe that dated run only.
> No GPU cache experiment was repeated during recovery.

# Current Native Pipeline Cache Audit

## Current Source Versus History

The dated2026-09-30 goal entry describes a native application cache, but the
current source does not implement that path. `native/src/gfx/renderer.rs`
requests transport/timing features, not PIPELINE_CACHE. Production constructors
in `gfx/pro_trace.rs`, `pro_transport.rs`, `pro_image_pass.rs` and `pipelines.rs`
use cache:None. Driver-managed caching may still work. Read the old entry as
historical evidence, NOT as proof that current native persistence is present.
Targeted reachable native/src history and worker search found no old native
cache implementation to restore; commit48568b55 is the browser device cache.

The locked wgpu24.0.5 API documents application-managed PipelineCache as
Vulkan-only and Rust-only. This audit does not change backend selection or claim
DX12/Metal/browser support. Current startup/compiler configuration is unchanged.

## Material Gate

The old result already showed cached1.961s versus uncached-warm1.946s on NVIDIA.
Do not repeat it as a new successful optimization. The bounded successor tests
the CURRENT exact detailed Solar81117-byte source, not the old ten-pipeline graph,
to decide whether restoring persistence would help this current compiler target.
It is an early tools-only gate, not production-layout/native-host integration.

`native/src/bin/pipeline-cache-probe.rs` accepts exactly one owned fixture pass,
Vulkan only, and separately records module/pipeline creation. It requests cache
support in all three arms, including off, so device features remain identical.
An own local cache envelope retains exact source/entry/adapter/driver identity,
bounded payload and corruption checksum. Unknown/malformed JSON, wrong identity,
empty/oversized/corrupt data reject before the unsafe driver-data API. The checksum
is NOT authentication: downloaded/foreign/untrusted cache blobs must never be
imported through this diagnostic. wgpu retains fallback:true validation.
Writes use create-new; the probe refuses to overwrite prior cache/report evidence.
It is NOT a production atomic-replacement cache implementation.

## Actual Separate-Process Results

RTX3060Ti/NVIDIA617.42/Vulkan, same frozen source SHA
0a0dd466a751119daed58c37346ab03a2767c608b5fd17234e8a137178ad3f52,
entry specularMain, auto layout, no dispatch. Fixture is
docs/evidence/planet-regression-isolation-2026-10-30/single-point-v1-solar-pipeline.json.

| Process | Application Cache | Module | Pipeline | Combined |
| --- | --- | --- | --- | --- |
| write1 | Empty, saves457636bytes |50.451ms|17539.378ms|17589.829ms|
| load1 | Provides457636saved bytes |50.391ms|97.862ms|148.253ms|
| off1 | None, driver already warm |51.472ms|82.143ms|133.615ms|

All three PASS/errors[]. Empty-cache process32458 terminal exit0; load/off
finished normally, no job/window left. Matching source/entry/adapter/byte counts
checked from actual reports. Raw evidence prefix native-cache-current-*.json
in the directory above. The proprietary opaque driver cache stays only in ignored
.air-agents/native-cache-current-v1/cache.json; it is NOT committed/distributed.

Conclusion: NO demonstrated extra benefit over the already-warm driver cache.
Do not port this probe as an NVIDIA cold-compilation fix or rerun the unchanged
sequence. The comparison does not establish a statistically meaningful difference
between148ms and134ms, or explain Chrome/DX12 compilation delays. Cache bytes
provided alone do not prove a driver cache hit. Other devices/shaders/backends,
production explicit layouts and integrated restart behavior are untested here.

Four Rust unit tests PASS: identity/schema, corruption/extent, JSON roundtrip,
unknown/malformed/out-of-range envelope rejection. Build PASS2.45s. Independent
reused Codex worker audited code/history read-only before the gate; no paid Cursor
retry. No shader/frame math, host startup policy, native window, browser action
or production deployment changed. Probe sourcef48c378dd3c4dabe04365944bd9621820db89de6
(formatting after measured runs changed no executable logic).
Independent source-only final review found no blocking issue for the trusted-local
diagnostic and confirmed control parity. It explicitly retained the external
data-provenance precondition; subsequent source4e208b89 clarifies that comment
without changing executable logic. No further GPU run or host integration followed.

## Remaining Work

Current native persistent cache remains NOT IMPLEMENTED. A future product cache
may be useful for supported platforms, but this scoped NVIDIA performance gate
is CLOSED/no host integration. Do not confuse this with browser in-process
immutable pipeline reuse, which is a different implemented contract.
The measured browser frame44ms and first-changed-shader compilation remain the
priorities. Full game/platform parity goal remains active, not complete. Browser
foreground/camera-crossing acceptance is still unavailable and must not be
bypassed with another automation stack.
