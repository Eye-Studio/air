# Dynamic Quadrature Bounds: Not Promoted

## Decision

Changing the compiler shape of the same12view/four-sun quadrature did NOT show
acceptable cold compilation. The candidate remains test-only; no frame-uniform
extension or loop rewrite was applied to the ordinary renderer.

The existing header-cache job was first re-read, not restarted: it had completed
successfully with279180.2ms cached vs217334.5ms oracle, semantic2.1/17.3ms,
errors[]. It also failed the cost gate. See
`docs/evidence/relief-header-cache-2026-10-27/completed-transcript.json` records
the observed tool values explicitly as a transcription, not an independent
artifact; the later AX file accidentally captured only an unchanged-tree diff.

## Candidate And Evidence

`tests/helpers/dynamic-atmosphere-loops.mjs` replaces only checked canonical
loop bounds/divisors, retains optical/solar/body tests and reduction order, and
adds bounded integer counts with zero/invalid values selecting12and4. Its test
frame appends one vec4 at byte496, total512; existing offsets are untouched.
That is NOT binding-size compatible with existing496byte buffers.

`tests/atmosphere-cooperative-gpu.html?shape=dynamic` compares this sequential
variant with actual canonical equations. Controlled18cases/72components were
bit-identical, solar query counts matched, lost-solar-shadow mutant changed6.
With actual ETOPO/GLO30 actor/camera fields,72components were bit-identical,
counts matched, lost-scattering mutant changed39, GPU errors[]. A final run
also verifies uniform[0,0,0,0] yields zero color/count differences vs legacy.
The final isolated real-module compile was15.993s candidate/14.105s legacy;
this is not scene startup or FPS. Evidence in
`docs/evidence/dynamic-atmosphere-2026-10-27/`.

`tools/stage-dynamic-atmosphere-qa.mjs` generates exact production Direct prepare
and atmosphere modules and real RHI layouts. `tests/production-compile-gpu.html`
completed Direct prepare258831ms, atmosphere115862.3ms, errors[]. No terrain,
solar query or sample was dropped. Driver cache/foreground scheduling were not
controlled, but there is no demonstrated startup win and no promotion.

## ABI Review For Any Future Revival

Codex Halley performed a read-only audit in this worktree and was closed.
Browser allocation is `rhi/webgpu.js`31vec4; writers already clear all bytes.
Native derives allocation/min binding from the generated shared ABI. Future
promotion must update the actual header and browser allocation together, the
496/31/124 expectations in native-scene-abi-export and scene_abi_tests, and add
a496byte rejection in scene-abi-probe. Keep frozen400byte history unchanged.
Custom GPU Frames are in atmosphere-segment,solar-energy,atmosphere-composite;
solar history SHA guards need narrowly reviewed normalization, not repinning.
None of these production ABI changes was made for the rejected experiment.

The next implemented direction is capability-based exclusion of disabled cloud
transport, not more header/loop variants: docs/cloud-capability-2026-10-27.md.
