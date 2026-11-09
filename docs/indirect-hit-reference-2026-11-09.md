# Independent Secondary-Hit Reference

Composed follow-up: `indirect-composed-reference-2026-11-09.md` now also compares
the controlled final output with an alternate point-sky reference. It does not
turn this sampled hit qualification into full-scene or FPS acceptance.

## Implementation

The previous goal turn was PROGRESS: pushed1f104f525 split the actual indirect
fallback and retained successful sky/noGI/omission GPU smoke. It left the lit
secondary-hit path unqualified. The full project goal remains active.

`shaders/webgpu/indirect-hit-reference.mjs:buildIndirectHitReference` assembles
a diagnostic reference from the actual canonical physical point-origin source.
Only the secondary helper's name and its miss branch change. All hit lighting,
Sun visibility, atmospheric extinction, character/prop tests and body-root
dependencies remain byte-identical. No recorded-root substitution is used in
this reference. It rejects unsupported source forms instead of silently
accepting a different oracle. It does not trace the scene or evaluate sky misses.

Independent inputs: G3b0,80B/slot (ro,rd,normal/t,color/emission,tag/state);
output G3b1,16B/slot; G3b2,16B admission. Bounds/tags/finite/unit-ray/nonemissive
guards leave rejected outputs poisoned. Seven storage buffers, zero storage
textures. Eight source tests and four existing-binary Naga variants pass; this
alone is not GPU proof.

`tools/compile-indirect-sky-continuation.mjs` adds explicit `hit-reference` mode.
`tools/helpers/indirect-sky-continuation-smoke.mjs` uses the same actual surface,
terrain, relief, house/props and floor G-buffer as the previous smoke. It now
retains raw lane origins/directions, actual GPU input buffers and per-case frame.
After each full graph completes, it independently packs the actual hit inputs,
executes the canonical reference, and compares F32 lane radiance, not the
half-float composed output or total energy diluted by sky light.

`tools/helpers/indirect-hit-validation.mjs` owns nine isolated cases: original
Sun, north-facing Sun at15/45/75degrees, Sun disabled, atmospheric extinction
disabled, missing hitRoot, missing sky sunRoot, and noGI. Missing-hit output
must remain NaN while a corresponding canonical hit is actually lit. NoGI must
preserve staged RGBA exactly. Completed hit channels use absolute1e-6 plus
relative1e-5 tolerance; the retained result was exactly equal in F32.

## Actual Evidence

Owned D3D12 child26628/session90756 exited0 in60.6912304s, GPU errors0 including
teardown. NVIDIA RTX3060Ti/Ampere, driver32.0.16.2114. All nine cases passed;
eighteen per-case/reference validation scopes were null. Byte-authenticated
sources, actual shader/layout requests, raw terrain/relief/props, lane captures,
reference input words/output and process receipt are retained in
`docs/evidence/indirect-hit-reference-20261109`.

Each ordinary case has two exact sky continuations and two secondary hits.
One real nonemissive hit becomes lit under the north-facing Sun. Its canonical
RGB energies were2.057410/2.016824/.772863 at15/45/75degrees. Disabling atmosphere
gave3.275648. All completed-hit channels matched the independent reference
exactly (max absolute difference0). The other hit remained unlit. Sun-off
reference and composed output were zeroRGB with preserved7.25alpha.

Omitting hitRoot leaves the lit hit pending[needsSky2,completed0], with all
composed output channels poisoned, despite positive canonical reference energy.
Omitting sky sunRoot also leaves output poisoned. NoGI gives exactly
[.5,.5,.5,7.25], with no hit inputs published to the reference.

Observed prepare: graph trace12.193s/root5.758s; independent hit oracle31.403s.
These are not cold-cache guarantees or frame times. The reference is diagnostic
only and is not added to the production frame graph or startup workload.

## Review And Limits

Independent review found filtering could silently skip zero-distance or NaN
hits; finite/state validation now precedes filtering, t==0 remains valid, and
zero metadata is allowed only for explicit noGI. Follow-up review found vacuous
empty Sun-off coverage and a missing-active-case gap; final gates require exactly
nine unique modes and nonempty actual-hit coverage in every active case. Five
pure tests include all-black, wrong RGB, missing completion, stale/pending tags,
NaN fields, zero-t, disappearing hits, duplicates and missing cases.

The second gate hardening postdates the GPU source snapshot. All saved raw
inputs/results pass the final stricter validator offline; no GPU rerun or source
repinning was used. Archive tests reconstruct input words and every comparison,
check all scopes, retain omission controls and authenticate the original bytes.

This qualifies sampled secondary-hit radiance, not independent sky integration,
scene-trace equivalence, whole-frame image, arbitrary receivers/clouds/actors,
native parity, cold startup or FPS. No host/default activation, new web/native
build or production deployment is claimed. Public remains38d29799d. Next gates:
exact full-output/sky oracle, bounded frontend ownership/tiling, then actual
producer-inclusive full-frame performance before promotion.
