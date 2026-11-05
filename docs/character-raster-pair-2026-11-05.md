# Authored Character Raster Pair

## Decision

Canonical CPU/GPU image admission remains FAILED. No production/default change,
deployment, FPS improvement or world-transport acceptance is claimed.
The new shared-current-stream control is bit-exact across all 24 MRT banks
(four authored poses, mono and stereo). This isolates the tested downstream
raster routing from the small original CPU/GPU skinning differences; it does
not establish canonical equivalence or explain ordinary Earth Specular cost.

## Method And Sources

- `tools/character-raster-pair-fixture.mjs` loads the actual FBX assets and shared
  model preparation/skinning: 65,691 vertices, 94,800 triangles. Original CPU
  matrices are retained, not rounded to create a GPU-friendly oracle.
- `tools/character-raster-pair-codec.mjs` preserves explicit LE f32/u32 streams
  and original matrix numbers. Input SHA-256 is
  `d7514f0edc855d0e17ec3a8af30788f1bfd34765cfab2df2939687b51c63e88f`.
- `tests/character-raster-pair-gpu.mjs` uses actual character-pass, skin owner,
  character/ray-header WGSL and authored material textures. At 128x128 it draws
  CPU, GPU, GPU-capable CPU fallback, then CPU using exact readback GPU current
  positions/normals. History, model, UV and per-eye inputs remain unchanged.
- Three MRTs retain HDR rgba16float, normal/distance rgba32float and motion/flags
  rgba16float. Separate stereo eye uniforms and foreground occlusion are tested.
- Fixed gates: exact coverage/flags, HDR abs .002 + rel .002, distance .0001 m,
  normal .0002, motion .02 px. Each stereo eye requires visible moving pixels.
  Wrong-current, wrong-previous-model and wrong-previous-stream controls must fail.
- `tests/helpers/character-raster-pair-retirement.mjs` retires every owner and
  resource despite cleanup failure, destroys device last, closes texture bitmaps
  on errors and preserves even falsy primary exceptions. No GPU before Run.

## Actual NVIDIA Results

V2 exposed inadequate framing/coverage and was not accepted. V3 improved fixture
framing and independent eye/history/occlusion checks, not tolerances. V4 added
the exact-current-stream causal control. V5 contains final error-path cleanup
fixes and was actually run in the same existing HTTPS QA tab on NVIDIA Ampere.
Its complete raw report is byte-identical to V4, SHA-256
`653dd3d4a8d588830b4823b06bf59166b4c5f7ce8c1d7fa100251a18b869e27e`.

Canonical failed pixels: mono idle/run/turn/jump 4/0/1/4; stereo 5/1/5/6:
26 total, zero coverage mismatches. Maximum distance difference .000191927 m,
normal .00249654, HDR .00170898 and motion .015625 px. Original CPU/GPU vertex
positions differ by at most 7.184e-7 m and normals by 2.458e-7. Do not infer
primitive ownership or conditioning without examining the retained triangles.

All eight fallback draws are bit-exact to original CPU. All three negative
controls reject. The occlusion witness removes 49 pixels, below its declared
50-pixel requirement: that gate remains FAILED, not waived. The eight draws
using the same GPU current vertex streams are bit-exact across all three MRTs.
Validation errors are empty and owned resources/device were destroyed.

## Reproduction And Retention

Use `tools/stage-character-raster-pair.mjs ABS_HOST_DIST UNIQUE_NAME` with the
existing HTTPS host, then its explicit Run/download controls. Do not run timing
or ordinary gameplay in parallel. Final source and exact served bundle hashes,
raw report gzip, analyses and staging receipt are in
`docs/evidence/character-raster-pair-*-v5-20261105.*`.
Historical V2/V3/V4 compressed reports/bundles retain failed/intermediate checks.
Texture pins describe host files, not independent HTTP delivery verification;
both raster arms share the same actual uploaded texture views.

`tests/character-raster-pair-evidence.test.mjs` regenerates the deterministic
fixture from tracked FBXs, checks source/bundle/report hashes and reanalyzes
every raw bank. Do not commit the duplicate 9 MiB input gzip or raw JSON copies.
Focused fixture/codec/analyzer/cleanup tests also reject malformed, blank-eye,
common-mode and wrong-history evidence. Final full Node suite with concurrency4
and existing Naga validator: 3776 PASS, 24 SKIP, zero FAIL, 132.409 s. This is
not a fresh native build or full-game pipeline/image/performance acceptance.

## Next Boundary

Use retained CPU/GPU vertices, indices and failed-pixel MRTs for offline
primitive/barycentric conditioning diagnosis. Do not repeat unchanged cost
runs, revive cost-closed refit-only defaults or relax gates. Full-world shadow,
reflections, temporal/post effects, native/VR parity, NVIDIA startup and ordinary
Earth FPS remain OPEN. Nsight Graphics 2026.3.1 installation was independently
confirmed on disk after the user completed setup; no capture or counter-access
acceptance follows from installation. Security/driver/TDR settings unchanged.
