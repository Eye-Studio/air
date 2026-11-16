# Local Lighting Call Pressure

Status: source attribution and OFF candidate, NOT a compile/FPS improvement.
Previous goal turn saved v4 evidence; this turn inspects the remaining local
lighting closure instead of repeating frozen sky matrices.

`tools/helpers/wgsl-call-pressure.mjs` counts syntactic call-site expansion using
the canonical comment masker/function parser. It excludes dead functions and
builtins, rejects recursion/duplicates and uses exact BigInt counts. It does NOT
model loop unrolling, exclusive branches, constants, compiler IR or GPU work.

Current generated dry world DirectLighting (default generator parameters,
not the archived camera-pair v4 bank):87,135 source characters/133 reachable
functions; expansion proxy5,002,788 characters. `globalReliefTexel` has2,016
syntactic copies, `globalReliefWrapX`2,016 and `globalReliefReadElev`3,024.
This explains why file length alone is inadequate, not the cause of100s waits.

## Shared First Coarse Row Candidate

`shaders/webgpu/coarse-relief-row-sharing.mjs` is an unregistered transform.
The canonical coarse sampler repeats identical first-row sampling separately
for north pole, south pole and interior. With a valid integer DEM height,
clamping rawY already makes iy0 or height-1 at the respective pole. Move that
first row before the two early returns, preserving all interpolation order and
keeping the second row AFTER both returns. Static texel sites halve8->4;
the Direct closure's texel-copy proxy correspondingly halves2,016->1,008.
Exact source-boundary guards reject changed policies. No defaults/quality,
bindings, sample counts, roots or scene configuration change.

Five source/graph/Naga tests pass. The GPU sampler qualification below closes
only seam/pole sampling; full shader compile comparison and full-frame cost
remain OPEN. Do not present static copies as driver instruction counts. Do not
activate or deploy before those gates; this is not another unchanged hoist run.

## Actual Sampler GPU Qualification

`tools/coarse-relief-row-sharing-gpu.mjs` uses the shared owned D3D12 storage
probe. Child2288 exited0/1.105s/errors0/diagnostics0. Both recorded v3 and v4
packets passed65,440bit-exact finite results, including a global integer-degree
grid, precise polar-transition neighbours, both poles, seam neighbours and
wrapped longitudes. A shifted-longitude control changed64,690samples per packet.
The two packets share the same2160x1080coarse field: this proves compatibility
with both packet containers, not independent geographic datasets or point-root
agreement. No browser or native renderer was changed.

Archive `docs/evidence/coarse-relief-row-sharing-gpu-20261116.zip`, SHA256
`e1fb6098efbd951c3d51a4df682794b33310bd9f6bd953a6e6a7c3188a7447c7`, retains
raw input/output/fields/WGSL/source and terminal owner receipt. Replay test
recomputes equality, finite values, geographic coverage and positive controls.
The runtime/full-frame gate remains OPEN; the compile candidate was rejected below.

## Compile Candidate Rejected

First owner596 exited1 before GPU: historical harness expected an older source
hash. The new route pins current Specular source
`da435d94f653844a1d4443cc305ae01dc26741d65afdd62f2ffe383406a6c9c7` separately;
old probe pins remain unchanged. Corrected child27248 exited0/240.906s with
no diagnostics/validation/device errors, one3060Ti/D3D12 device, production
explicit layouts and standard8storageBuffers/8storageTextures.

| Full Specular local stage | Module + pipeline API ms |
| --- | ---: |
| Original82,077bytes | 101,298.8104 |
| Shared row81,807bytes | 111,434.4375 |

The candidate is about10% slower in this serial observation. Cache/order and
contention prevent a universal regression claim, but there is NO evidence of
compile improvement. REJECT for activation; no unchanged retry, no full-RHI
trial for this candidate and no default/native/production changes. The successful
sampler agreement is retained, not substituted for the failed purpose.

Compile archive `docs/evidence/coarse-relief-row-sharing-compile-20261116.zip`,
SHA256 `848fd0aa345e62045da91860895573c5f13719142758431ed76937e3fe45ed35`,
includes failed setup, current full WGSL, layouts, driver snapshots, diagnostics,
API intervals and terminal owner. Replay recomputes both totals and rejection.

## Independent Specular Review

Correction after inspecting current builder and later reports: the recommendation
in the review below was stale. The external arena and portable8-buffer host
were already implemented, followed by a receiver-loop character workload that
fails all8 median cost gates. See `docs/lab-character-specular-rhi-2026-11-11.md`
and `docs/rocket-specular-portable-flags-2026-11-11.md`. Do not duplicate this
step. Original review retained below to explain the corrected handoff.

Codex Herschel performed a bounded read-only review, no GPU/build/browser work.
SpecularLighting reaches the same body query through headlamp and line-light
visibility; sky/solar are already separate. The still-untried structural boundary
is a visibility arena separate from canonical384B continuation records, preserving
Prepare/Expand/Solar/Compose identities. See
`docs/rocket-specular-shadow-batch-2026-11-11.md`; prior448B/576B layouts were
rejected, so do not repeat them or silently add a ninth storage binding.
