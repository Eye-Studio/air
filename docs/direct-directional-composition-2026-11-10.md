# Shared Direct Sun Visibility

## Implementation

`shaders/webgpu/ray-direct-query-composer.js` now exposes
`composeClearDirectTransport` and `getClearStageCatalog`. It extends the existing
sky/surface/local graph rather than introducing another planet-intersection
implementation. Browser `rhi/webgpu-pro-pipelines.js` and native isolated exports
in `native/tools/assemble-shaders.mjs` select this graph when all three existing
sky, surface-solar and local query flags are enabled. Defaults remain OFF.

The catalog has 18 IDs, 13 distinct WGSL modules and 19/59 ordered dispatches
without/with line lights. Five body IDs share one actual pipeline; both local
and Sun character IDs share another. Storage remains one 464-byte record per
tile pixel, with the existing 16-byte tile uniform and resource contracts.

## Invariants

Directional work uses kind 3 and phase 1; local work retains kind 2. Query lanes
0..9 hold biased origin, direction and state. States are invalid 0, blocked 1,
body pending 2, character pending 3 and clear 4. Parallel kernels write their
own lane only; the serial reducer owns shared error publication and releases
the pool before surface-air work. Sky and ring early-outs precede writes.

Hard shadows retain the original single ray; sampled shadows retain the exact
10 directions, offsets and ordered average; analytic shadows retain the original
12 box samples, sphere factor and center character query. The analytic canonical
branch has no planet-root call: this compiler refactor does not invent one.
Character distance is exactly 1e20 for Sun, unchanged distance-minus-.02 for
local emitters. Earlier factories and historical output pins remain unchanged.

## Reproducible Evidence

`docs/evidence/direct-directional-composition-20261110/qualification.zip`:
23,978,657 bytes, SHA-256
`2be187f8cbedb46c0d22e410c7e39b92c8c701a9c4d84014b75addd601a3379f`.
`tools/pack-direct-directional-evidence.mjs` verifies raw packets, WGSL, results,
timestamps and explicit omission controls. Run:

```text
node --test tests/direct-directional-composer.test.mjs tests/direct-directional-composer-evidence.test.mjs tests/direct-sky-query-host.test.mjs tests/native-local-composer-export.test.mjs
```

Full Direct child 30956 exited 0 after 31.899 s: 16 F16 outputs exactly match
the authenticated canonical Earth/ETOPO fixture, including house/floor witnesses.
All 13 omission controls reject. The first 256x192 tile has 49,151 ordinary
receivers; actual prefix states independently prove 4,809 pending body and
15,542 pending character rows. The last 64-column tile has no eligible
non-gravity Sun receivers and is deliberately NOT used for those controls.

Controlled child 32020 exited 0 after 3.119 s on RTX 3060 Ti/D3D12: 21 exact
solar F32 cases and six invalid/omitted-stage cases, with 14 body witness
channels. This includes mode and intensity boundaries, grazing/reversed Sun,
small/large discs and triangle-BVH character cases. Current-source tests compare
all executed modules; reauthenticated completion/value forgeries must reject.

Independent Mendel checks: native export 3 tests passed, all 72 actual candidate
modules passed Naga; final read-only integration/sampling review found no
actionable defects. Focused coordinator checks: 20 composer/host/native tests
and 13 retained/new evidence tests passed. The historical host fixture retains
its fixed pre-sky base and before hashes; only exact after-source deltas change.
Full root suite: 6,366 tests, 6,328 passed, 38 skipped, zero failures in 327.912 s
(`.air-agents/direct-directional-full-tests-20261110.log`, session 8242 exit 0).
Then serial offline `cargo check --manifest-path native/Cargo.toml --bin gl-native`
passed in 15.46 s, 58 pre-existing warnings (session 76642 exit 0). Default native
generated shaders were checked, not execution of the composed native window.
Assembly/name validation passed. Browser production build was intentionally
not run: the root build writes `dist`, which must not replace the selected LAN
release with research work. Mendel is closed; no owned GPU/test job remains.

## Limits And Next Gate

This is canonical numeric and protocol qualification, not ordinary startup,
native-window parity, full-game FPS or production promotion. Chrome remains
open at the user's request and competes for GPU time. Do not infer isolated
dispatch improvement or cold-cache ratios from these samples.

Observed compilation: primary trace 14.142 s, shared planet body 11.675 s,
Sun producer 136 ms, solar reducer 40 ms. Four body and one character entries
reuse already-created pipelines. These are one controlled run, not a promise
of one-second compilation on arbitrary hardware. Full-frame cost, memory,
ordinary host startup and remaining primary/secondary compile closures remain
required before default activation or deployment. Selected runtime b522636f7
and its public deployment are unchanged by this opt-in integration.
