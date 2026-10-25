# Rocket Ordinary Menu Port - 2026-10-25

## Scope And Sources

Clean candidate based on c6b4ea6103af8f769ab4f750aec6103698834dae,
not an overlay of the dirty primary checkout. `env/browser/scene-menu.js` and
`index.html` expose an explicitly experimental Rocket card. The browser host
maps its environment to Earth while preserving mission identity. Menu alone
does not construct the renderer. `env/browser/rocket-world.mjs` owns the session,
abortable controls and contact adapter; the game runtime owns fixed-step flight.
Previous component contracts remain in rocket-live-world-2026-10-25.md and
rocket-pad-contacts-2026-10-25.md.

## Rendering And Ownership

`rhi/rigid-pro-pass.mjs` and `shaders/webgpu/rigid-pro-surface.mjs` render the
imported opaque mesh into the shared HDR/metric-hit targets. The shared rigid
BRDF is factored without replacing transport with another shading model.
Hit flags64/16 identify rigid motion/late atmosphere; negative Hit2 alpha stores
roughness as -2-roughness. Rigid history eligibility is zero until a real rigid
motion-history owner exists. Do not reinterpret it as character geometry.

`env/browser/presenter.js` composes actor, rigid and plume in each eye, then
finishes that view. Legacy actor SSR retains its preliminary output; a rigid-only
view defers the otherwise redundant output. The lazy rgba32float metric snapshot
in `rhi/webgpu-frame-targets.js` copies actual Hit0, reuses it within a size, and
invalidates it on resize. Other scenes allocate no rigid snapshot.

RHI owns uploaded atlases and in-flight uploads. Close aborts fetch/decode, checks
ownership after awaited mip pipeline creation and before submission, and drains
already-started uploads/compilers/queue before destroying resources. Browser
WebGPU compilation itself cannot be cancelled. Never destroy its device early.
`tests/rigid-mipmap-lifetime.test.mjs` executes the close-during-compile case.

## Reproducible Evidence

Clean sequential suite with AIR_WGSL_VALIDATOR pointing to the existing local
Naga validator: `node --test --test-concurrency=1 tests/*.test.mjs`:
1197 tests,1196 PASS,0 FAIL,1 SKIP,40.74s. Local log:
`.air-agents/rocket-release-tests-lifetime-20261025.log` (untracked evidence).
Historical reflection hashes were retained; an exact, single-occurrence inverse
of the reviewed rigid decoder extension restores the frozen baseline. Negative
tests reject changed flags, roughness encoding and duplicated decoder blocks.

Ordinary Chrome entry on trusted HTTPS4202, same reused tab: menu -> rocket,
textured source mesh on Earth, thrust/cutoff and return to menu, errors[].
Manual +1s steps gave370.74m/13.88m/s and391.64m/27.94m/s, with fuel consumption,
bounded smoke and flame state. Then ordinary Lab rendered with actor and no
console errors. This verifies neither native mission parity nor good FPS.

QA scheduling remained about1Hz despite visible/focused DOM. Reported full GPU
times were roughly80-90ms with variable clocks; rigid pass about0.07ms. These are
not matched foreground performance or a100FPS success. Cold core compilation
was still pending at46.9s before eventually completing; startup target is open.

Scoped native runner `-SkipRun` with existing libclang completed graphics-only
app check and4 native-Jolt probe unit tests. This older clean runner does NOT
establish the default-Jolt application or execute all GPU pipelines.

## Open Acceptance

Early-exit/re-entry observation superseded on52afc612:
docs/release-52af-readiness-2026-10-25.md. Ordinary Orbit cancellation/Lab entry,
explicit compiler retirement wait and return to landing checked. Historical
unaccepted observations below remain for provenance, not a current blanket
ban on promotion after the newer gate. Cold compiler/performance limits remain.

Final built bundle app.d9b2cb20da.js was exercised from the ordinary menu.
An early exit during initial loading restored the menu with errors[], but the
next entry displayed the existing GPU-retirement wait and later DOMSnapshot
timed out. Cause not isolated: do not call the early-close runtime gate passed
or publish this candidate as stable. The deterministic mip-lifetime test passes,
but is narrower than browser compiler/retirement responsiveness. Final build
and11-pass assembly checks passed; a green build does not waive this blocker.
Later the same tab responded and entered the requested Rocket scene, showing
core-pass compilation67.6s. This was a long responsiveness stall, not proof of a
permanent crash. Committed source audit for7f3c7263 passed: cleanSource=true,
no ignored runtime assets/unpublished entries. Feature branch pushed only.

No authored separable stage/fairing/payload mesh, canonical rocket shadow or
reflection BVH, native mission, free tumbling or global terrain re-entry contacts.
Finite tangent pad and controlled attitude are deliberate current limitations.
Transparent plume remains approximate, not volumetric smoke/light feedback.
The menu labels staging unfinished. No publication is implied by local build,
commit or this document; verify public revision independently after a rollout.

The broader platform-parity goal stays active, including water, geography,
shader cold-start, foreground performance, native and XR gates.
