# Active Receiver Queue: Cost Rejected

## Material Delta

Actual frame217 has28853 active reflection receivers/440492pixels. Ordinary
Specular launches all view tiles/five stages; per-invocation eligibility already
rejects inactive pixels, but there is no receiver queue. This candidate compacts
eligible original gid.xy on GPU and dispatches ONLY Expand from that queue.
Prepare/Lighting/Solar/Compose keep original scheduling. Not a renamed root
cache, geometric broadphase, fission or root-direction software sort trial.

`rhi/specular-receiver-queue.mjs` pins original Expand, moves its unchanged body
into a helper and maps64x1 compact invocations back to original tile coordinates.
Scan uses8x8 workgroups, uniform shared prefix and one atomic reservation per
group. Metadata/list/indirect args have owned buffers. Each tile executes original
Prepare, reset, scan, finalize, indirect Expand, then unchanged remaining stages.
Dense overflow fallback reconstructs original tile coordinates; no ray/terrain
math, tolerance, materials or feature defaults changed. Original full source
bytes can be recovered by removing the diagnostic wrapper/declarations.

Host `compileReceiverQueueVariant` in replay owner validates capacity against
the original plan and device/storage/workgroup caps before allocation. Failed
compile destroys unpublished buffers; close drains pending work. Expand group3
omits indirect args to avoid simultaneous storage/indirect usage. Helper layouts
retain only frame uniform, hit0 and scratch/tile plus queue resources.

Boole authored helper/tests and audited admission. Its initial review missed the
TRANSITIVE Scan->glassTilePixel->proPixelCoord->view uniform dependency. Coordinator
found/fixed it BEFORE queue GPU compilation; worker added a closure regression.
The v1 page only ran reference controls, then closed. Actual queue/cost work used
exclusive v2 path in the same Chrome4/tab1570324723/HTTPS16564, no new tabs/server.

## GPU Acceptance And Rejection

Original frame217 capture/source identities retained in bounded raw JSON:
`docs/evidence/specular-receiver-queue-20261104.json`. Queue source SHA256
`089526508cd57ab3380cd7cfe884cea0250057d347d73964a371989e720ddb13`.
Actual Expand pipeline compiled6083.2ms, helpers34/52.2/32ms; not a cold-start
comparison or a universal compiler guarantee. Initial same-owner references
twice exact; first queue and post-control recovery exact. Omit scan gives44232
mismatched halfwords, proving missing work is visible to full-output comparison.

Fixed16AB/BA blocks x4samples, plus2warmup blocks: every144complete F16 outputs
exact. Per-pass timestamps include reset/scan/finalize/indirect work, not CPU
uploads/readback.64measured intervals per arm, Type7quantiles:

| Arm | Median ms | P95 ms |
| --- | ---: | ---: |
| Reference | 28.540928 | 37.3817344 |
| Active receiver queue | 29.229056 | 48.66048 |

Fixed gate >=5% lower median/no-worse p95 FAILS; measured median gain-2.411%.
**CLOSED/COST_REJECT**, not a production optimization. No prefix/block/shape/
atomic/ordering rescue on the same workload absent materially new bottleneck
evidence. This does not prove every possible receiver-admission algorithm fails,
nor attribute time to a particular queue substage, bandwidth or occupancy.
Adjacent NVIDIA observation P8/210MHz,30.95W/30% GPU is not synchronized hardware
profiling or foreground game FPS. Existing Nsight license/install gate untouched.

MutationlitColor gives3word differences; final two references restore exact.
Console errors0 and Close replay completed (recorded after acceptance sequence).
No ordinary shader/native ABI/settings/public release changed. Earth FPS and
the complete original goal remain open. Native Vulkan image disagreement is
not waived by this browser-only result.

Final focused49tests passed540.497ms; full3374/3319PASS/55skip/0fail58466.3634ms.
CPU tests cover captured-source preservation, transitive closure, all capture
tiles, sparse/dense/partial/overflow mappings. Mock host tests cover scheduling,
indirect ownership, failed publish and cleanup, not WGSL execution. No paid Cursor
retry under the provider breaker. Boole closed; coordinator integrated/validated.
