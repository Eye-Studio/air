# Pipeline API Phase Telemetry

`rhi/webgpu-pipeline-cache.js` accepts observeCompilation=false and an injectable
clock. Opt-in snapshots add compilationPhases with at most128 API operation
records and dropped count. Records identify createShaderModule,
getCompilationInfo and createComputePipelineAsync separately, with source
character count, pipeline entry point where available, status and timestamps.
They do not contain WGSL text. Detached frozen snapshots cannot change owners.

These are host-observed API intervals, not isolated compiler CPU, driver time or
GPU duration. A fulfilled getCompilationInfo operation may return diagnostics
that subsequently reject the build. API fulfillment does not imply a valid
shader. Clock exceptions/nonfinite/backward values produce timingError and null
times without changing actual compilation. Ring eviction does not reinsert an
old record when a pending operation settles. Logs are bounded diagnostics, not
a complete causal trace; module records do not identify every shared consumer.

Default execution does not call the telemetry clock or add snapshot fields.
Exact cache keys, shared promises, admission guards, retired-device handling,
resource ownership and eviction policy are unchanged.

`rhi/webgpu-device-session.js` enables this only with unique
framePerf=1&compilePhasePerf=1 on loopback. Menu creation still acquires no GPU.
Browser scene diagnostics include the device-session snapshot. Existing ready
Rocket tab was NOT reloaded and does not gain instrumentation retroactively.
No actual API-phase GPU capture, startup improvement or FPS fix is claimed.

47CPU/mock checks pass across pipeline phase/host policy, pipeline cache,
device session, actual Pro assembly cache and post cache tests. Reproduce with
`node --test tests/pipeline-compilation-phases.test.mjs tests/pipeline-compilation-phase-host.test.mjs tests/webgpu-pipeline-cache.test.mjs tests/webgpu-device-session.test.mjs tests/pro-session-pipeline-cache.test.mjs tests/post-session-pipeline-cache.test.mjs`.

Independent CPU-only selection observation on the actual79632triangle/78cluster
forest (100warm,500measured) was median0.2143ms/P950.2991ms on this host. This
is not GPU/whole-frame acceptance; no micro-optimization followed because the
ordinary Rocket atmosphere is orders of magnitude more expensive.
