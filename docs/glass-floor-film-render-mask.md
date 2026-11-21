# Glass Floor Film Render Mask (GPU Staging)

Opt-in standalone GPU staging pass for **render-only** floor-film exclusion.
Not an app hookup, CPU-only rewrite, fluid/solver mutation, or cap-geometry
removal. Complements the CPU transfer ledger in
[`glass-floor-film-transfer.md`](glass-floor-film-transfer.md) by staging GPU
exclusion inputs for the same revision/count before publication.

## Entry Points

| Path | Role |
| --- | --- |
| `shaders/compute/liquid-floor-film-mask.wgsl` | Validate then stage |
| `rhi/liquid-floor-film-mask-gpu.mjs` | Opt-in owner / ABI packer / coarse+cap stage |
| `rhi/liquid-sparse-surface-gpu.mjs` | QA `stageFloorFilmCoarseCap` (no joint commit) |
| `shaders/compute/liquid-component-tags.wgsl` | Default tags + `*WithFilm` dual exclusion |
| `shaders/compute/liquid-component-caps.wgsl` | Default caps + `*WithFilm` dual exclusion |
| `tests/water-floor-film-mask.test.mjs` | CPU mock ownership/ABI/rollback/staging |

`createFloorFilmMaskGpu(device, source, options?)` mirrors
`liquid-component-tags-gpu` conventions: snapshot buffer usage before awaits,
allocate owned render outputs only, leave external fluid buffers untouched,
and retire uniforms to the caller.

`createFloorFilmCoarseCapStageGpu` reuses that mask owner, owns an identity
`particleIndices[i]==i` map, and encodes authenticated film bits into render-only
tag positions and cap candidates. Sparse
`stageFloorFilmExclusions:true` + `sources.filmMask` exposes
`stageFloorFilmCoarseCap`; default `reconstruct` is unchanged and still joint-
commits without film.

## ABI

Uniform `FilmMaskParams.control` (16 B):

| Word | Meaning |
| --- | --- |
| 0 | particle `count` (0..8192) |
| 1 | `revision` (>=1) |
| 2 | `maskCount` (0..count) |
| 3 | must be 0 |

Bindings:

0. uniform params
1. `originalParticles` read-only `vec4f` (solver/fluid; never written)
2. `transferIndices` read-only `u32` exact particle indices
3. `maskStatus` atomic `u32[4]` fail-closed ledger
4. `maskedRenderParticles` owned `vec4f[8192]` second stream
5. `exclusionBits` owned `u32[256]` bitset (8192 bits)

Host must pre-write `maskStatus` as `[0, count, revision, maskCount]` before
encode. Mismatched status vs uniform diagnoses stale revision/count/mask.

Film-aware tag/cap uniforms carry the same `revision` in control.y and require
`particleIndices` plus live `filmMaskStatus` / `exclusionBits`. Missing map or
`particleIndices[slot]!=slot` fails closed; never infer the particle from x/z.

## Passes

1. `validateFloorFilmMask` (1×1): buffer/params checks; same revision/count/
   maskCount as status; every live particle finite with `w==1` and local
   `|xyz|<=4096`; reject out-of-range (before variable indexing) or duplicate
   indices via a fixed zero-initialized 256-word local scratch bitmap with
   per-index read/write bit tests (**O(maskCount)**, not nested pairwise).
   Failure including a late duplicate must not write outputs. Only after all
   checks pass, copy scratch into `exclusionBits`. Any defect ORs `status[0]`
   and aborts with no new bit publication. Particle checks, status words and
   ABI are unchanged.
2. `stageFloorFilmMask` (128×64): only when `status[0]==0`. Copies `xyz` into
   the owned stream with transferred `w=0` (coarse skip) and remainder `w=1`.
   Trailing slots zero. Does not rewrite fluid state.
3. QA sparse staging order: topology → isolation → mask validate/stage →
   `validate/copyComponentTagsWithFilm` → coarse field on dual-excluded
   positions → `prepare/build/finalizeComponentCapsWithFilm` (same relative
   order as default reconstruct). Tag `w=0` when isolated **or** film-bit set;
   cap radius only when isolated **and** not filmed. **No** `joint.encode` /
   accepted-buffer commit.

Consumers must treat outputs as untrusted while `status[0]!=0`. Exclusion bits
are intended for admission **before** cap publication. This module does **not**
retire cap/coarse GPU geometry; do not claim cap removal from staging alone.

## Checks And Open Gates

Focused Node mock suite covers packer rejects, distinct-storage encode,
validate→stage dispatch order, owned output sizes, destroy/rollback of owned
buffers with external fluid retention, uniform caller retirement, shader
source cost-structure pins for the linear scratch duplicate path, dual
exclusion / stable index mapping pins, staging pass order, stale input reject,
and absence of joint commit. No runtime GPU, browser, rebuild, or deploy was
executed.

Still required for film renderer/publication:

1. Same-revision film GPU publication that may admit staged coarse/cap handles
   into joint accepted buffers (staging must not bypass this).
2. Atomic GPU retirement of transferred coarse/cap sample IDs in the same
   admission path that publishes film (see transfer doc gate).
3. Actual GPU/Naga/browser/native image and puddle/FPS acceptance.
