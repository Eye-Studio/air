# GPU Sky Query Producer Execution

Successor to `docs/solar-input-gather-2026-11-06.md`. This is captured numerical
execution, NOT ordinary renderer integration, a complete Solar graph, or FPS proof.

## Shared Owner And Reader

`rhi/webgpu-body-query-batch.mjs` supports mutually exclusive CPU `queryBytes`
and GPU `queryCount` modes. GPU mode requires positive u32 generationTag/viewport,
includes all four allocations in its byte budget, uploads no request coordinates,
starts fresh zero-initialized readiness, and poisons results. It owns the 16-byte
LE admission uniform. Partial allocation/encoding still has explicit cleanup.

`encodeProducer` and root `encode` must use the same device/snapshot/view/frame
AND command encoder, guaranteeing recorded producer-before-consumer order. Each
is single-use. Producer tile dynamic offsets are explicit. Any recorded work
requires a caller-supplied completion fence before disposal; the owner neither
submits nor waits on the queue itself. CPU default behavior remains covered.
Sparse viewport arrays reject before allocation (independent review finding).

`tools/exact-solar-input-rays.mjs` derives nested leaf offsets from actual source
types and checks bounded framing, UTF-8, Prepare/Expand/capture hashes, distinct
new export kind/phase, tile/ABI alignment/nonoverlap and payload SHA. It returns
owned raw records and ordered negative-leaf indices. The Prepare reader remains
unchanged and rejects the new kind. Retained actual fixture:65,536records,
11,463active,5,087sky,zero nonfinite active fields.

## Actual Dawn D3D12 Run

`tools/sky-body-query-dawn-qa.mjs` uses the original/published pinned captures
and byte-identical scene buffers. Inputs are original Vulkan GPU Prepare+Expand
records, NOT CPU-reconstructed requests. The shared GPU gather writes32-byte
requests and readiness; the shared root reads them in the next pass. A separate
original-source reference performs direct root calls from those same records.
This is numerical execution of D3D12 on imported Vulkan-produced records, not
proof that native D3D12 Expand produces identical records or of full backend parity.

Actual RTX3060Ti / D3D12 driver32.0.16.2114 final run:

- 10,174published slots,5,087directions byte-identical to exact leaf inputs.
- 131,072result slots (including inactive poison) bit-identical to reference;
  zero mismatches/nonfinite published roots. Baseline roots are ALL misses.
- Omitted producer retains poison across all131,072results.
- GPU producer with tag8 instead of admitted7 publishes the same query bytes
  but leaves all results poisoned. No CPU overwrite of readiness was used.
- Changed-direction shader control points every view query toward the planet;
  all5,087view roots become positive. Sun slots remain unchanged. This is a
  producer-source mutation control, not a CPU input mutation or a scene speedup.
- Validation scopes/uncaptured errors/device loss:0; process exit0.

Final/reference root SHA:
`c5fcc92f96836eb2800e99c6f1a675b3e1c051fa44e4d10acc4a705ee19ec1a2`.
Final compile timings: gather15.205ms/root1547.907ms/reference2685.033ms.
These are different-work pipeline timings, NOT a whole-Solar speedup ratio.
No GPU timestamps or ordinary Chrome frame timings were collected here.

Retained report/logs/15 gzip readbacks:
`docs/evidence/sky-query-gpu-20261106/` (~172KB compressed data).
`tools/verify-sky-body-query-readback.mjs` independently checks artifact hashes,
all active/inactive readiness, poison, exact directions, full root identity and
changed-view/unchanged-Sun controls against the retained exact input fixture.
Semantic mutants fail even after updating their artifact hashes.

## Runtime Lifetime Investigation

Two initial tag-LAST sequences exited with native access violation0xc0000005
after omitted readback/start of badTag; moving tag first passed but was NOT a fix.
The packaged webgpu0.6.2 README Lifetime section states that create()'s JS object
owns the Dawn implementation. `tools/dawn-runtime-owner.mjs` now keeps an explicit
observable reference until the callback, including GPU cleanup, has settled.
It removes only its own Symbol reference on success/failure; nested owners work.

Both the inline pin and final shared-owner implementation passed the ORIGINAL
tag-last order with identical artifacts. This supports a lifetime explanation,
not a native stack-trace proof or a guarantee against every driver/native crash.
Before-owner crash/tag-first and inline-owner logs are retained, not discarded.
No driver/security/counter/TDR settings were changed. All owned jobs are terminal.

57focused Node tests pass/0skip (owner,protocol,gather,reader,lifetime,readback,
guard). No full repository/build/image/FPS claim. One independent Codex worker
implemented the reader and reviewed owner/runner; Cursor breaker stays in force.

## Remaining Gates

The ordinary host still does not select this graph. Next implement dependent
volume-Sun request generation from current view roots and canonical reduction,
then a complete Solar consumer and same-image/whole-component compilation and
GPU-cost comparison. Native Rust/Metal consumers, normal scene startup, browser
visual/FPS, physical quality and the full original goal remain OPEN. No deploy
is appropriate for this QA-only checkpoint.
