# Camera-Preserving Sparse Indirect And Exact Hole Fill

## Result And Scope

Final fixed-Earth D3D12 measurement: exact **34.963456ms**, complete sparse
transport + reconstruction + exact hole fill **16.318464ms** (about 2.14x faster).
This is warmed 512x320 indirect-component GPU time, not game FPS, cold startup,
moving-camera quality, native parity or production admission. No scene enables
the new owner and no public deployment was made. The full goal remains active.

Previous goal checkpoint `5748be405` qualified/rejected weaker budget/lane-only
candidates. This continuation implements a different complete transport path,
not a repeated unchanged experiment or a reduction in radiometric energy.

## Shared Method

`rhi/webgpu-indirect-continuation.mjs` adds explicit `pixelStride:2` and a
nonmutating `validateInput` preflight. The grid is ceil(viewSize/2), while the
actual 124/128-float camera, full resolution, eye offset, F64 origin and borrowed
G-buffers remain unchanged. `shaders/webgpu/indirect-pixel-stride.mjs` maps grid
coordinates to view-local even/even pixels. Every selected hit therefore uses
its original full-resolution camera ray and metric distance. No downsampled
depth is reinterpreted as a different ray.

`shaders/webgpu/indirect-reconstruction.mjs` consumes six storage textures plus
a view-local coverage SSBO and an owned 512B frame. It reconstructs **incoming
radiance**, not already albedo-colored illumination: divide source GI by the
same diffuse material factor as `loadPrimaryHit`, filter valid per-channel
estimates, then apply the receiver's diffuse factor. A zero source color channel
cannot explain a nonzero target channel. Sampled pixels retain exact GI.

The 3x3 sparse-grid neighborhood rejects different flags/regular sphere IDs,
normal dot below .95, and symmetric world-plane errors above
max(.01m,.002*minDistance). Position differences use camera-relative ray*t,
avoiding common global-position cancellation. Sky, ring, water, emissive
receivers and metric distance >=80m retain base only, matching the canonical
indirect eligibility. Coverage jitter is rejected; ray-Y sign must be -1 or +1.
This does not qualify arbitrary lens-jittered G-buffers.

Coverage codes describe provenance: 0 needs exact fill, 1 sampled, 2 reconstructed,
3 bypass. `specializeIndirectCoverageFallback` adds a read-only mask only to
the full-resolution classify stage. It resets validity **before** skipping
nonzero mask entries, so resolve cannot overwrite reconstructed pixels with
stale state. Geometry, light, four-sample selection and physical weights are
unchanged; classify remains within the eight-SSBO limit.

`rhi/webgpu-reconstructed-indirect.mjs` owns zero-RGB/base-alpha and sparse
textures, per-view frame and coverage buffer. It encodes zero-base -> sparse
exact owner -> spatial reconstruction -> mask-gated full-resolution exact owner.
`exactFallback:true` is the default for this explicit owner; disabling it is an
incomplete diagnostic candidate. It is not the game's default renderer.

Both owners share immutable-code/layout pipelines. Same-encoder views retain
distinct slots. All fences register synchronously; repeated submit returns the
same completion promise. Neither the first finished fence nor a failed fence
allows early texture reuse. Failed work quarantines until device loss; partial
encoding requires whole-encoder discard. Preflight validates borrowed inputs
and **both** sparse/full tile plans before outer allocation. Preparation close
checks propagate into inner compilation. Disposal drains both owners and still
destroys outer resources after an inner disposal error.

## Executed Evidence

`docs/evidence/reconstructed-indirect-20261109/` preserves three successful
generations and two non-passing appendices. Its independent packer/verifier
reconstructs raw F16 pixels, coverage, range eligibility, group energy and
timestamp medians, with reauthenticated corruption controls. Original reports
and source generations stay unchanged; no retroactive GPU qualification.

- Prefallback GPU2: owned session36500, child32524, exit0/22.0926162s.
  38.469632 ->11.370496ms, but 84 missing pixels and no 80m filter guard.
- First exact-fill generation: session61721/child28908, exit0/22.9057291s.
  34.930688 ->16.187392ms; all84 holes match full exact bytes, all other pixels
  match the earlier reconstruction. Historical no-80m-guard source retained.
- Final generation: session13493/child6548, exit0/21.9916701s.
  34.963456 ->16.318464ms; 40,960 sampled pixels match full exact RGBA bytes.
  Coverage `[84,40928,122700,128]`; all84 code0 pixels receive exact fills.
  The128 >=80m receivers bypass correctly. 163,408 stable-domain pixels retain
  prior coverage/reconstruction;432 range-boundary pixels are separately scoped.
- Actual reconstruction controls preserve cross-albedo planar energy exactly,
  reject a thin unsampled depth strip, retain poison as invalid coverage, and
  bypass distant receivers. Every final control has maximum error0.

All successful reports have zero GPU errors. Destinations are poisoned and every
timed output is read back, including sparse values and coverage. Six alternating
measured pairs follow warm-up. Final total-energy difference is ~0.1831%; pixel
L1 difference remains ~21.6% against the noisy four-ray reference. Those numbers
are not an independent converged reference or proof of temporal/image quality.
The inspected PNG is isolated indirect light, not the final game image.

The initial GPU run rejected reserved WGSL identifier `target`; the actual
compiler diagnostic and failed source are retained. Another final attempt
correctly failed an obsolete whole-prior-coverage assertion after fixing the
80m eligibility. The corrected comparison independently derives stable/range
sets from F32 depths, checks >=80m bypass against the exact base, and still checks
every hole against exact transport. Neither failure is relabelled successful.

## Integration And Remaining Gates

Web build completed137.4s: `app.9ea0699e2d.js`, `character.8257807903.js`,
`styles.be87a848e6.css`, dirty `5748be405` local snapshot. The bundled default
owner includes both new optional guards; the reconstruction owner is not imported
by the game entry. This is not a LAN/public receipt. Offline native check passed
in13.28s with existing warnings; default pass assembly also passed. Neither
check executes this candidate in native or the ordinary browser.

Final full Node run: 5872 tests, 5834 pass, 38 skip, zero failures,126.175s.
The archive's seven tests independently reconstruct successful raw evidence and
reject both hash-level and reauthenticated semantic corruption. Final shader
and pipeline bytes were executed; the later owner comment only clarifies mask
provenance and does not retroactively replace archived source snapshots.

Next: connect an explicitly selected frontend path through the central compiler
and actual frame targets, validate moving cameras/characters and lighting
boundaries, then qualify temporal reconstruction and full-frame cost. Preserve
the normal, eligibility, alpha, material and fallback contracts. Do not enable
solely from a scalar speedup, silently leave holes, or repeat this fixed workload
as proof of broader scene/platform quality. Native/XR/optics parity remains open.
