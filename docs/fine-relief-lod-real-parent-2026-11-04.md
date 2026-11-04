# Shared Global Parent And Fine LOD Sampling

## Implementation And Invariants

`shaders/webgpu/global-relief.js:createGlobalReliefCoarseHeightWGSL` owns the
existing global longitude wrap, clamped-row texel access, polar-cap collapse
and coarse bilinear formulas. The production generator now calls that helper;
no duplicate implementation or new import is needed in the old loader.
Default generated production WGSL is byte-identical to a640c0790: 28,197 bytes,
SHA256 `9017bf42768730f0c9e5da4605a9645fb0365b4915dc4017394b4291fe45b97a`.
The helper is binding-free and accepts storage/prefix/read/header identifiers.
This is a source refactor, not a changed production shader or optimization.

`shaders/webgpu/fine-relief-lod-sampling.mjs:createFineReliefLodGeographicSamplingWGSL`
composes that actual coarse helper with the previously verified fine helper.
It validates finite normalized coordinates and the complete disabled v5 packet
before reading parent data; nonfinite parent output yields invalid `(0,0)`.
Then the same fine-layer sampler applies its geographic support/blend. The
caller no longer supplies an independently sourced parent height. The parent
payload and fine data come from the same owned sampling packet. Longitude
must still be normalized to [-180,180] in the world layer before f32 upload.

No root/traversal/normal implementation is enabled by the sampling packet.
Extrema/Lipschitz remain deliberately zero and enabled=0; old versions1-4 readers
reject v5. Canonical actor/Jolt, point and dual-window sources are unchanged.
Standalone sampling repeats header validation at the composed and fine entry;
this is not an admitted per-ray game-cost design or measured FPS improvement.

## Reproducible Evidence

`tools/fine-relief-lod-sampling-fixture.mjs` retains its old constant-parent
mode. New `--real-parent` mode loads the actual decoded global source and
the same verified ETOPO fine tiles. It does not replace the parent with a test
constant. Existing native readback executable accepts the explicit f32 schema.

```text
node tools/fine-relief-lod-sampling-fixture.mjs <new-absolute-directory> --real-parent
relief-lod-sampler-probe.exe <directory>/level-0.json
```

Run all13 `inputs.json` cases plus its omitted-store negative control. On
RTX3060Ti/Vulkan/NVIDIA617.42, four levels0/1/5/10 pass266queries each with no
mismatches or uncaptured errors. Queries cover the detailed window's support,
seams and corners plus actual global heights at poles, cap boundaries and
both sides of the longitude seam. Maximum observed difference from CPU F64
blend at uploaded F32 coordinates is0.0550406724214554m, below the unchanged
0.1m comparison tolerance. This is not a GPU error certificate.

Nine corrupt-input cases also pass: prior six plus all-NaN parent payload,
NaN pole metadata and infinite parent width. Omitted-store control fails all
266queries as required; output poison cannot be mistaken for a successful run.
Tracked report `docs/evidence/fine-relief-lod-real-parent-sampling-20261104.json`
includes input/shader/query/packet hashes and bounded raw readbacks. Reproducible
local input directory: `.geo-lod-real-parent-final-20261104/`.

Independent Pauli authored six source-level tests in
`tests/fine-relief-lod-parent-sampling.test.mjs`: pinned production expansion,
shared helper bodies, parameter isolation, input injection rejection and
validation-before-parent ordering. All25relief-related test files pass171tests,
no skip/TODO (4769.3125ms observed). Assembly check passes separately; it is not
GPU compilation. GPU evidence above is actual Vulkan execution, not an assembly
claim. Probe timings are host wall clocks, not frame GPU timings or FPS.

`npm run build` completes (126.6s including asset preparation/copying), producing
candidate `app.92b9242509.js` and `character.14be957a94.js`. Output metadata names
the pre-commit a640c0790 dirty source, not a deployed release. Offline
`cargo check --bin gl-native` passes (21.31s, existing warnings). This is not a
native window/HMD test. Neither candidate dist nor its build info was promoted
to the ordinary local HTTPS server or production.

## Open Admission

No browser/native game default, live RHI packet, public/LAN runtime or deploy
changed. Next: geographic F32 error and normal/seam/root competition, then
transactional RHI generation/context publication and actual image/frame-cost
gates. CPU F64 cover margins do not certify the observed GPU differences.
Do not reuse canonical Lipschitz for coarse data or evict secondary/Solar
geometry from primary-camera visibility. Native game binding18 ownership and
Metal/browser acceptance remain separate; a standalone Vulkan probe is not parity.
