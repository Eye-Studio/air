# Split-color shared source milestone — 2026-11-14

Scope: shared source/layout only, following
[reviewed design](specular-split-color-design-2026-11-14.md). No native host,
exported platform source bank, browser activation or phone build is selected.
No GPU pipeline, image or performance acceptance is implied by Naga.

The explicit factory option is `specularStorage:'split-color-v1'`, with
maxSpheres32/worldGeometry:false/primaryWater:false/dryWaterSource:true. The
default/absent option preserves the original five files and complete manifest;
pre-change SHA-256 pins cover both ordinary dry and explicit dry-water source.
Unsupported options/combinations and legacy transforms must reject the banked
contract rather than silently interpreting it as the old AoS layout.

The shared typed variant defines Header80, LeafInput160 and vec4 Color16 arrays
at fixed capacity16384, inside existing group2/binding0. Starts are0/1310720/
3932160; binding bytes4194304. Group2/binding1 retains tile parameters. Manifest
reports fixed binding bytes, bank offsets/strides/capacity, typed layouts and
per-stage ownership; it does not advertise an AoS bytesPerPixel256 contract.
Allocation for tiny views would need4MiB, and host wiring remains a separate gate.

Prepare publishes headers; Expand publishes immutable leaf input plus initial
zero color; Local and Solar write color only. Solar receives prior color as an
explicit argument; it does not reconstruct the old176-byte mutable leaf.
Compose reads header and color, not leaf data. The existing stage guards, shade
arithmetic/order, reflected-sky restoration, emissive/unshaded/status/water-mode
branches and pass-through/output paths must remain unchanged.

The shared factory owns all five source modules together. Native's old Adreno
whole-leaf adapter is not applied to this new ABI, and native does not yet accept
or allocate the fixed banks. Aperture, shadow-query and cooperative adapters
remain old-layout-only and must fail closed on the new graph.

## Verification receipt

Source milestone verified; runtime gates below remain OPEN. Focused commands:

```text
cargo build --offline --manifest-path native/Cargo.toml --bin wgsl-validate
node --test tests/specular-split-color.test.mjs tests/specular-split-color-naga.test.mjs
env AIR_WGSL_VALIDATOR=/absolute/path/native/target/debug/wgsl-validate node --test tests/specular-compact.test.mjs
```

Receipts:7/7 source-contract tests PASS after positive-controlled negatives;
all5 complete stages validate through Naga for BOTH lineLighting:false/true
(10modules,0skips); canonical compact suite13/13 PASS with its optional Naga
checks explicitly enabled. Additional native compact-source3/3 and public-docs6/6
checks pass. These are focused source/layout checks, not a green full suite.

The original direct negative tests used a non-sealed input that could already
reject. They were corrected BEFORE acceptance: each mutation now starts with a
sealed dry graph and asserts positive unmutated acceptance first. The corrected
7/7 run supersedes that earlier nonqualifying negative result.

The source tests independently pin canonical output, recompute dependent typed
offsets, cover all55tight partial tiles for610x1356, check stage ownership and
helper equivalence, and exercise unsupported/layout/source-policy negatives.
The standalone existing validator parses and validates all five COMPLETE WGSL
stages; it creates no GPU device. A missing validator is not Naga acceptance.

## Open gates

Review this source milestone before host changes. Future host work needs explicit
fixed-binding allocation, layout identity/cache keys, immutable dry owner and
target/revision admission. Then actual backend pipeline linking, full intermediate
and final images (including positive sky/full actor/shadow/motion), poisoned
inactive banks, partial/stereo/resize/OFFON lifecycle, and same-phone complete
frame cost. Adreno may still reject the new aggregate input or retain high
register/aliasing cost. No speed claim is made from source or memory size.

The factory's dry-source parameter checks are NOT attestation of live GPU scene
buffers. That owner/generation admission remains required before host execution.


Follow-up: [native host + Metal correctness](specular-split-color-native-metal-2026-11-14.md)
adds an OFF fixed-binding host and authored Metal image/lifecycle evidence.
The source-only scope above is historical; Android/performance gates remain open.


Subsequent [Adreno qualification](specular-split-color-adreno-2026-11-14.md)
FAILED first LocalLighting link on testedAdreno810/0800.46 withERROR_UNKNOWN
and device loss. Metal/source acceptance above is not Android support; no B
steady-state timing exists. Candidate remains OFF, accepted APK restored.
