# Optical Lens State In Staged Reflections

## Implementation

`shaders/webgpu/aperture-lens-specular.mjs` adapts the existing finalized dry
Specular graph without changing its five stages,384B compact record or group2
tile/continuation ABI. Group3 holds the same16B sequence plus view-local8x8
uint demand. Every stage validates demand bit0 and reads the authoritative
F16 lens from `gbufHit3.zw` after bounds checks, before records/camera work.
The source is the lens actually quantized before tracing, not a new random
sample. Geometry, material and light transport bodies remain canonical.

The adapter changes audited physical camera legs while retaining nominal
planet precision anchors. It restores only literal canonical camera getters
that prior stage pruning removed. Unknown camera consumers reject; clouds,
water and deferred primary sky are not silently admitted. Original/default
source remains unchanged. This is not an ordinary runtime registration.

The new module uses the shared lens-state ABI from
`engine/render/aperture-lens-state-plan.mjs`. It does not introduce another
lens format, primary target or camera coordinate convention. Continuation
storage remains a separate, significant cost: the diagnostic's96x64 tile
uses2,359,296B. Full-screen384B-per-pixel storage is NOT production admission;
the renderer still needs bounded tile/worklist ownership.

## Actual Verification

`tools/aperture-specular-gpu.mjs` renders fresh optical primary and Direct,
then executes all five actual reflection stages. The controlled Lab authors a
reflective floor and sphere, one emissive surface, enabled reflection flags
and a30m reflection range. Reflections cannot pass this gate by being disabled.

`tools/helpers/aperture-specular-fixture.mjs` also executes an unadapted staged
reference with independently reconstructed CPU origin/direction per pixel.
Its global origin override is valid only for this Lab fixture, not world
precision code. A third bank deliberately uses a zero lens with otherwise
identical primary state. Continuation records are poisoned before each run;
the fixture submits/maps between variants before reusing the record buffer.

| RGB Comparison | Mean Absolute | Maximum |
| --- | ---: | ---: |
| Optical stages vs CPU-camera stages | 0.0000001660 | 0.0009765625 |
| Direct input vs CPU-camera Direct | 0.0000001577 | 0.0009765625 |
| Wrong-lens stages vs reference | 0.08754800 | 2.75634766 |
| Reflected output vs Direct input | 0.17264927 | 2.75244141 |

The strict .004 maximum parity gate passes; the wrong-lens control fails that
same bound and the reflection contribution is nonzero. Actual/reference/wrong
outputs are finite. Primary Hit3 is byte-identical before/after actual and
wrong reflection consumers. Effects alpha is packed atmospheric distance,
not opacity. It is not interpreted as a bokeh sample count.

One lens sample at96x64 is transport evidence, not a low-noise optical image,
converged path tracer, game frame rate or full scene acceptance. An inspected
fixed-tone-map triptych of actual/reference/wrong readbacks agrees with the
numeric comparison, but remains a low-resolution component visualization.

Actual D3D12 job27656 exited0 in7.274s under the existing6GiB/120s/4GiB-free/
256MiB artifact guards. Individual Lab candidate pipeline creations were
about79/381/481/603/67ms. Cache state was not controlled; these are not cold
compile benchmarks or promises for world/Metal/other GPUs. No GPU frame
timestamps or whole-game performance gate were taken.

`native/tools/export-aperture-specular.mjs` exports the same five-stage source
for Lab, dry world and overview relief. All15 actual exports passed Naga.
They are not native pipeline/image execution or game startup acceptance.

## Retained Receipts

`docs/evidence/aperture-specular-20261108/index.json` pins51 GPU artifacts,
16 native artifacts and14 source snapshots. Current WGSL regenerates the five
executed candidate modules exactly modulo checkout line endings. Numeric and
compressed artifacts retain strict raw/stored hashes. Native manifests keep
`gpuExecuted:false` and `runtimeActivated:false`.

`node --test tests/aperture-lens-specular.test.mjs tests/aperture-specular-evidence.test.mjs`

Nine tests cover all three source profiles, unchanged ABI/nominal anchors,
strict source/contract rejection, fresh HDR parity, failed wrong-ray control,
real reflection contribution, ray reconstruction and retained receipts.
Full Node suite:4686 passed,38 skipped,zero failures (96.29s). All owned GPU,
export and test processes are terminal. No ordinary browser/native launch or
new packaging run was needed for these unregistered optional factories.

## Configuration Audit Correction

The ordinary UI maps aperture percentage to a world-space diameter; the
default15% gives0.06m and the maximum is0.4m. The stress fixture's1.5m is not
the ordinary default. No duplicated radius/diameter factor or mm-to-m factor
was established. Displayed virtual focal-mm/f-stop belong to a separate
exposure model, so full physical camera/UI unification remains a distinct
requirement; do not reduce the aperture merely to hide sparse sampling errors.

An initial read-only suggestion that roll bypassed history rejection was
withdrawn after checking existing production motion eligibility in `post.js`
and `ray-motion.js`. Published post already rejects same-pixel history for
actual surface screen motion, including basis rotation. Its prior evidence is
`post-history-motion-2026-11-04.md`. No new roll/history defect was proven and
no redundant reset was added that would destroy motion-blur correspondence.

## Open Gates

Ordinary game activation, per-frame tile/resource ownership, Glossy/Glass/
atmosphere/finish/motion alignment, real character visibility and bounded
denoising/history remain open. Existing grain is not accepted finished bokeh.
World, stereo/VR, textured LOD, moving-camera and screen-resolution cost need
their own evidence. No production deployment or new web/native launch is
claimed, and the full project goal remains active.
