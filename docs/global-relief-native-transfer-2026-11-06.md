# Shared Global Relief Transfer

## Implemented Boundary

The native world layer can now admit the exact base global GPU packet produced
by the existing browser/world implementation. It does not implement a second
height sampler, slope estimator or planet mesh, and creates no local flat patch.

- `engine/terrain/global-relief-contract.mjs` owns base dimensions, datum, limits
  and header names. Existing global producer uses those unchanged values.
- `tools/global-relief-transfer.mjs` calls `decodeGlobalRelief().gpuPacket(radius)`
  and serializes every F32 word explicitly little-endian. Manifest binds dimensions,
  body radius, format/version, byte counts and source/payload SHA-256.
- `native/tools/export-global-relief-contract.mjs` exports the same constants
  to Cargo OUT_DIR, invoked and watched by `native/build.rs`.
- `native/src/world/relief_packet.rs` owns immutable words and retained source/
  payload identity. It has no filesystem, platform, wgpu or simulation dependency.
- `native/src/bin/global-relief-transfer-probe.rs` is a bounded CPU-only consumer
  witness, not a renderer or alternative game entrypoint.

Header semantics are checked against actual shared WGSL: version is word 0,
enabled is word 1, header length 16. Do not infer their names from the two
identical ones in a base packet. Extended fine/point headers are rejected rather
than accepted after silently removing detail. The existing higher-detail packet
formats and browser capability selection are unchanged.

## Invariants

Manifest <=16KiB; exact 2:1 bounded dimensions, LE payload length, finite words,
known version/datum/encoding, exact expected body radius, canonical SHA spelling,
actual payload digest, reserved-word rejection and sample/extrema/pole bounds.
The owned packet preserves every admitted F32 bit. Returned word slices are
read-only; source and payload hashes remain available to the world owner.

Payload integrity is NOT source authentication. `sourceSha256` is declared
provenance; the caller must validate it through its trusted source catalog or
outer verified asset manifest. This API cannot prove source derivation from a
manifest it receives alongside arbitrary bytes. The actual producer verification
below separately checked the pinned permanent source SHA before cooking.

## Actual Verification

Permanent source `assets/world/terrain/global/relief-10min.airdem`, 2160x1080,
9,331,232 bytes, SHA
28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b.
Actual Earth-radius 6,371,000 transfer: 2,332,816 words / 9,331,264 bytes, SHA
2ae6c8f223b080e875f074993ddb962ed661250b4654e3dc6006ce9f41577cdf.
All words equal the pre-change JS producer, not only a sample of heights.

Actual native-Jolt executable consumed this complete transfer and compared
every round-tripped LE word. Wrong-radius and corruption controls rejected.
This launched no window/device and performed no GPU rendering. Reproduce by
cooking the source with `createGlobalReliefTransfer(bytes, 6371000)` and:

```text
cargo run --locked --offline --manifest-path native/Cargo.toml \
  --features native-jolt --bin global-relief-transfer-probe -- \
  manifest.json payload.bin 6371000
```

12 Rust tests pass; four Node transfer tests cover producer bits, ownership,
malformed sources, native generated constants and actual WGSL header semantics.
54 earlier scoped global/fine tests passed before adding the extra header check.
Full Node suite: 3046 passed, 38 skipped, zero failures/86.604s. Its initial
failure caught the new contract missing from the QA overlay import closure;
`stage-relief-qa.mjs` now stages that dependency. The test was not weakened.
Final native all-targets check passed in 12.81s. First Rust include-path failure
was corrected; it is not represented as a passing build. Independent Codex
worker implemented admission/tests and reviewed the coordinator producer/probe;
review found `radius+1` may be unchanged at large f64 values, fixed by selecting
the next representable positive radius. No paid Cursor retry.

Raw generated transfer files and local logs remain under
`.air-agents/release-validation/global-relief-transfer-20261106-v1/` and root
`.global-relief-transfer-*.log`. Source data remains permanent assets; these
are QA serialization artifacts, not a replacement geographic cache.
Receipt: `docs/evidence/global-relief-native-transfer-20261106.json`.

Production web build passed in 167.2s (local dirty ce1532 snapshot), confirming
the new shared import is bundled. Local app0190252cb5/character30d8fba61a;
stylesbe87a848e6 unchanged. This is not the eventual CI bundle identity.
Readonly deploy preflight42130498856 found20555620KiB below20GiB. Existing
bounded retention42130805125 removed TWO old unused frontend tags, preserved
ten newest/all container-referenced images, and restored21189076KiB. No policy,
volume, container, threshold change or repeated notification test.

Published revision6b49f382ce2ef5d8f6018fd486e5aef7ec6895f2: workflow42131085418
SUCCESS. Trusted HTTPS verifier confirmed exact revision/HTML references/five
bundles/four UI assets; actual app.e29d1b9f7c.js and character.30d8fba61a.js.
No browser GPU/image or native scene activation acceptance follows from delivery.

## Not Yet Integrated

Ordinary native still lacks binding18 and the planetary data owner, active
global-capability shader profiles, transactional CPU/Jolt/props/GPU migration,
moving actor/view acquisition, fine/point transfer and photo-atlas parity.
No generated transfer has been added to native package inventories or activated
in scenes. This is the data-contract prerequisite, not completed planetary
parity, visible detailed terrain, GPU precision acceptance or an FPS fix.

Next integrate an owned generation through those existing world/provider
contracts, with rollback and collision/source parity, before ordinary activation.
Never enable global geometry over the old fixed collision patch merely because
this CPU transfer passes. Browser Use is unavailable; cloud-browser discovery
did not provide a local NVIDIA profiler, and no policy bypass was attempted.
