# Solar Query Producer Checkpoint

## Implementation

`shaders/webgpu/body-query-stage.mjs` now exposes shared protocol/layout assembly.
The default root source remains byte-identical. Optional ABI v2 adds a separate
u32 readiness array and 16-byte admission uniform: count, nonzero generation tag,
and target viewport. The consumer bounds all arrays before the tag check and
reads a request only when its readiness matches the admitted tag. Query padding
is not repurposed. This requires fresh per-generation storage; it is not permission
to reuse readiness from earlier tiles/frames.

`shaders/webgpu/sky-body-query-gather.mjs` builds a small GPU producer from the
actual dry Solar module. It selects two slots per compact record: view/body and
camera/Sun body blocker. The latter preserves the SECOND origin bias applied
inside opticalDepthToSun. It reads post-Expand leaf directions/hit distances,
preserves dry flag and negative-hit comparisons, reuses actual tile/view helpers,
and publishes readiness only after writing each admitted request. Atmosphere OFF
does not publish the camera/Sun slot. Records become read-only in this stage.
Canonical source-fragment contracts reject incompatible origin/eligibility changes.
Those contracts and source tests do not prove every possible future source edit.

No ordinary render graph selects either prototype. The existing CPU-upload
`rhi/webgpu-body-query-batch.mjs` is unchanged and does NOT own ABI v2 yet.
Volume/Sun requests require a subsequent producer after view/body results;
the 12-volume-query dependency and final reduction remain unimplemented.

## Actual GPU Input Export

`native/src/bin/specular-replay/ray_dump.rs` accepts opt-in
`AIR_REPLAY_RAY_PHASE=solar-input` only with the existing dump directory/tile
configuration. It restores captured inputs, runs the ORIGINAL Prepare and Expand
pipelines with each stage's own transport group, and exports one selected tile.
This is a separate submission after the checked frame, not an in-graph snapshot
or a performance benchmark. Default Prepare mode/metadata/filenames are retained.
Unknown/non-Unicode phase values and phase-without-directory fail before GPU setup.

The new AIRRAY01 kind is `exact-specular-solar-input-records`, phase `solar-input`,
dispatchStages 2, with the captured Expand SHA and Naga-derived nested leaf fields.
The old `tools/exact-relief-rays.mjs` intentionally rejects this different kind.
A bounded source/provenance-aware Solar reader is still required for downstream QA.

Actual Vulkan/RTX3060Ti run: two repeats, original capture
`7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596`,
tile 5, 65,536 records/25,165,824 payload bytes.
Observed layout: stride384, flags0/16, base origin64/direction80,
leaf direction224 and leaf hit distance240 (derived, not a new hardcoded ABI).
Both payloads match SHA
`5b744f29506b276b8b37dc53ccacff11583d10718a3ead089beb2745a74e026b`.
11,463 active records, 5,087 negative leaf distances, zero nonfinite active leaf
direction components. Counts/integrity were inspected directly from the raw export;
they are not a validated Solar-reader or GPU-gather numerical acceptance result.
Captured Expand SHA:
`3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859`.

New replay EXE SHA:
`92d9ff44d3041299e9a141b4985cf18cd545205035fcf3149949ee69bd62340a`.
Old `78eb2669...` executable preserved locally before rebuild.
Full checked frame output remains
`6b935978e9fb104ee54dc044efd81261c10bf4eb8b66d15f67bb7606c9398d39`,
460 halfword mismatches vs browser, maximum error .087890625, zero nonfinite.
The child correctly exits1; no tolerance or image acceptance was substituted.
GPU-dispatch samples20.360576/20.384192ms are not a matched speedup experiment.
Logs and gzip repeat00 are retained in `docs/evidence/solar-input-records-20261106/`.
Uncompressed AIRRAY01 file SHA:
`4e2c15f51d2237ca0684ba7211e7a4af5b3ee918c2bbe738a65c7995b1434675`.

## Validation And Limits

- Offline Rust replay build and six ray_dump unit tests pass.
- Focused source/owner/guard Node tests:36 pass/0 skip at this checkpoint.
- Naga validation on the ACTUAL published captured source passes for gather,
  readiness root and unchanged default root. No GPU pipeline execution implied.
- Gather:14,382 bytes, SHA
  `26fed8014039e0474d24f29e0e4c5c29e276a6ddc3b851747a93ba76d363e700`.
- Ready root:54,063 bytes, SHA
  `4dd0142ac27b9a1cc8033103244cea0fc399a3441dd8252b5a07f2419765f473`.
- Default root:53,685 bytes, unchanged SHA
  `69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc`.

NEXT: bounded Solar reader, GPU-produced query owner/readiness lifecycle, actual
gather -> root -> dependent producer -> consumer, omitted/wrong-generation/input
controls, full-image identity and whole-component compile/runtime cost. Browser
Use remains unavailable; ordinary browser/FPS, native-host/Metal parity and the
full original goal are OPEN. No QA-only deployment is warranted.
