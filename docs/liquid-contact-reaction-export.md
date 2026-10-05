# Liquid Contact Reaction Source Export

Checkpoint 2026-10-05. Shared WGSL specialization
(`engine/water/contact-reaction-source.mjs`) is integrated into the optional
production RHI path (`rhi/liquid-fluid-gpu.mjs`). Base
`liquid-motion.wgsl` / `liquid-frame.wgsl` ABI for bindings 0–7 stays unchanged.

## Bindings And Records

Specialized sources add `@binding(8) var<storage, read_write> contactReaction`.
Layout is **two `vec4f` per particle**: `J` then `K`, each with `.w == 0`.

| Record | Contents | Units |
| --- | --- | --- |
| `J` | `mass * result.reactionDeltaVelocity` | kg·m/s vessel opposite Δv |
| `K` | `mass * result.reactionMoment` | kg·m²/s about fixed solver origin |

No `dt` factor. Mass is `bitcast<f32>(parameters.limits.z)` on specialized
pipelines only; `limits.w` must stay `0`. Mass must be positive normal finite
f32. Capacity requires `arrayLength(contactReaction) >= 2*n`. Host preclears
the buffer once per frame; motion and frame **add** across substeps. No extra
global reaction side-channels.

## Injection Sites

- **Motion** `predictLiquid`: after successful physical
  `resolveLiquidWorldContact`, accumulate J/K with finite/padding guards; sticky
  `motionStatus[0]` on failure. `dt == 0` adds nothing.
- **Motion** appends `publishContactReaction`: host dispatches **after**
  `validateRootPublication` + `publishRoot`. Bind `motionStatus` to the **root**
  status slice and `publishedPositions` to a `>= 2*n` reaction publish buffer.
  Success copies accumulated records; root failure (or undersized bind) writes
  zeros. **No new sticky failure after root publication** — size/mass/mode must
  already be accepted. Do not fake a successful malformed publication.
- **Frame** `reconstructVelocity`: same add+guards after successful
  `liquidWorldProjectFinalVelocity`, before `trialVelocities` write; sticky
  `frameStatus[0]`. Frame `dt == 0` adds nothing.
- **Not instrumented:** `prepareCorrection` static density pseudo-time motion.
  Exported J/K are initial CCD (motion) + terminal projection (frame) only,
  **not** pressure.

Exact unique marker `// air-contact-reaction-export-v1` is fail-closed:
changed, duplicated, missing, or pre-existing specialized residue rejects.

## Open Gates

Pressure response, CCD two-way Jolt wiring, ordinary pour/puddle/volume/FPS,
native integration/runtime and final performance remain open. Assembly/Naga
success is not visual validation. This is not full pressure or ordinary-scene
feedback; the normal scene does not enable this option yet.

## Production RHI Ownership And Acceptance

Create the fluid owner with `contactReaction:true` and a root source. Only
`stepFrame` is allowed. Specialized initial-motion pipelines and terminal
reconstruction have eight storage bindings; static density motion and every
other ordinary bridge retain their base layouts/pipelines. Private uniform
word30 holds the physical density particle mass, not caller packet data.
Reject non-normal positive f32 mass before encoding. Two capacity-sized
32B-per-particle buffers belong to the existing fenced resource owner.

Working records clear ONCE per complete frame and add across all substeps.
Publication follows root validation/publication on the same encoder. Any
sticky phase failure zeroes every active output record. Output metadata is
`contactReaction:{buffer,count,stride:32,frameId,momentReference:'solver-origin-v1',
phases:'initial-ccd-and-terminal-projection',includesPressure:false}`.
This is latest-only storage, NOT an immutable snapshot. Count0 exposes no
active records; unused capacity may retain old bytes and must never be consumed.
Copy accepted data before a subsequent frame if deferred consumption is needed.
GPU reduction and immutable48B capture now exist as separate opt-in stages:
see `docs/liquid-contact-impulse.md` for actual GPU-to-Jolt evidence.
Ordinary Jolt substep interleaving remains open.

Reproduce source/host checks:
`node --test tests/liquid-contact-reaction-source.test.mjs tests/water-fluid-gpu-residency.test.mjs`.
Actual production execution: `/tests/liquid-contact-reaction-gpu.html`.
Twelve cases pass, errors empty, including exact-zero rejected roots,
late-substep failure, neighbor failure, wall/bottom impulses, floor exclusion,
mass scaling, two-substep non-double-counting, reused-owner pause/empty/resume,
terminal-only projection and overflow. The terminal-only case starts with
zero velocity and compressed neighbors; measured Jx9.5997011e-6kg*m/s matches
mass*((constrainedX-predictedX)/dt-finalVx), fixed-origin Kz-5.7598209e-7.
These records deliberately exclude density contact displacement reaction.
Evidence `.air-agents/contact-export-gpu-20261005.json` records assembled
source hashes and actual readback. Full1587JS tests/40.114s, build and Pro
assembly pass. No native GPU, Jolt contact application or finalFPS claim.
Legacy44-case production transaction regression passed again, errors empty;
`.air-agents/contact-export-legacy-gpu-20261005.json`.

Cursor57624af7 completed148.677s, three allowed files, no violations.
Coordinator integrated RHI/tests and actualGPU fixtures. Codex Raman reviewed
the RHI diff independently: no actionable finding; latest-only/empty-count
limits noted and covered in the repeated-owner GPU cases. Reviewer closed.
