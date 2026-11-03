# Actual Submitted Planet Source Capture

Successor to `primary-hit-grid-2026-11-03.md`. Diagnostic source fidelity,
not a performance fix or root/quality acceptance.

## Contract And Implementation

`rhi/webgpu-primary-readback.js` adds an on-demand source request. The RHI
records the actual uniform/terrain/relief buffer references for each primary
view. A pending request copies the next full-target mono frame on its OWN
production encoder, before submission; maps begin only after that encoder is
submitted. It does not sample mutable buffers from an unrelated later frame.
No request means no allocation/copy/map. All COPY_SRC usage is opt-in through
the existing loopback + framePerf + primaryHitProbe diagnostics gate.

The three copies have a combined64MiB ceiling and device buffer-size checks.
Uniform bytes must match all124 submitted f32 words. Validation scope errors,
poisoned copies, mapping errors and cancellation reject, never certify zeroes.
Sibling maps drain before destruction. Close rejects waiting requests, cancels
pending maps and drains owned work. Failed queue submission aborts the matching
capture without mapping. Source buffers themselves are borrowed, never retired
by the diagnostic owner. Metadata and exported byte sections are owned copies.

`env/browser/primary-hit-probe-ui.js` exposes a manual source capture and Blob
download; old URLs are revoked on replacement/abort. AIRPRI01 contains a12-byte
prefix, bounded JSON header, then exact uniform/terrain/relief sections with
offsets, sizes and SHA-256. Signed-zero word indices preserve what JSON alone
loses. `tools/primary-source-packet.mjs` rejects extent/order/checksum/trailing
and numeric-uniform mismatches. Legacy packets without zero-sign metadata
report those zero-only losses explicitly. Raw GPU bytes remain authoritative.

Binding capacity is NOT logical packet length. The reader derives known v1/
v3/v4 logical extents and runs existing strict source schema validation; unknown
schemas reject. The archived bytes retain the entire allocated binding tail.
No shader source, textures, GBuffer, object geometry or full-scene replay is
implied by this three-resource capture.

## Actual Runtime Evidence

Reused Chrome3/tab1570324723 and existing HTTPS4173; no new server/window/tab.
Private source-stage app5452af1339, character1a9d1ba752, workerb98aa7eba3.
Earth23/0/4000m daylight,788x559, monoFree, primary ON/admitted,258chunks,
planet-mesh-1/revision1. Source capture serial34 completed and browser download
actually wrote `primary-source-34.airprimary` (21791453bytes). The download
wait tool timed out/reset after the file was written; filesystem presence,
all section checksums and schema were independently verified. Reattachment
then reported debugger unavailable; no final screenshot/console query or
return-to-menu was possible. Do not call that a GPU crash without evidence.

Archive: `docs/evidence/primary-source-capture-2026-11-03/`.
Whole uncompressed SHA256:
`d03818780664970a5e88509e80342cd77670fa1e288ad89ef9ee0ffb0ed30845`.
Uniform496B; terrain1153432B; relief20635844B. Source is v3,2160x1080 ERP,
fine present,513x513 point field; logical11833716B with8802128B binding tail.
Logical source SHA:
`3a41738ea0dd6cb097287fdc27f6327c0bd254b33f74b0beea0cfe161a053dcb`.
This differs from the authored Everest fixture and now supplies the ACTUAL
game field for follow-up. The first exporter lost JSON zero signs at words72,
92,112 only; raw uniform SHA and bytes were intact. Subsequent exporter records
their indices; focused codec tests cover both forms. Final private-stage
app821f4e5bd1 contains those ownership/zero-sign/allocation refinements, not runtime-tested
after the browser connection loss. No public/default admission or deployment.

## Verification And Next

Independent Codex Turing added16VM/mock GPU tests, completed and closed.
Coordinator reviewed and ran29source/readback/codec checks, all PASS. They cover
next-encoder ownership, no pre-submit maps, map siblings, validation, abort,
close, byte budgets, poison, packet checksums/ownership/zero-sign and logical
extent. Full initial3814tests:3756PASS58skip0fail40.101s;26optional Naga checks
skipped because its environment variable was absent, NOT a shader success.
Explicit-validator follow-up is recorded in the handoff after completion.

Explicit AIR_WGSL_VALIDATOR follow-up:3814total/3782PASS32skip0fail43.358s,
exit0. After the final allocation-before-copy safety refinement, focused20PASS.
An additional authenticated archive test verifies the actual source above;
that evidence check is not a synthetic pixel/root or visual acceptance test.

Next use this actual logical packet plus captured camera/rays to separate
mesh interpolation, f32 field evaluation and canonical root tolerance in the
4km.7717m disagreement. Old GBuffer captures are separate frames: this packet
does not retroactively prove their full source identity or all-pixel equality.
Do not substitute the Everest field or compare metric depth to pixel LOD units.
Then qualify bounded moving-view reuse; fixed-cost A/B is already closed and
must not be unchanged-retimed. Overall goal remains active and incomplete.
