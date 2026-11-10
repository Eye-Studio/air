# Black Background Exposure Protection

User supplied a sunrise image: black ground, all-white astronaut from every
side, and similar white smoke after engine cutoff. This change addresses a
confirmed metering failure, not all missing sky irradiance or Sun transmission.

The old256sample geometric mean counted exact black as radiance0.0001. A
half-black, half0.3radiance image measured0.005477, demanding exposure43.82 to
reach target0.24. An otherwise ordinary0.3radiance receiver then becomes13.15
before display transfer and clips visually near white. The same applies to
smoke and bright sky; a zero-radiance ground cannot brighten at any exposure.

The live browser meter now opts into relative black-tail rejection. Each of
four64sample workgroups reduces its finite local peak first; samples below
max(1e-8,peak*.01) do not vote in the geometric mean. This is a metering policy,
not altered object light/material or a physical atmosphere model. Uniformly
dark scenes remain meterable; it is NOT a global brightness floor. All-black
input produces no accepted measurement rather than a fabricated dark signal.

Same256texture reads/32B result/5Hz asynchronous readback, no added GPU resources,
new binding, texture or full-screen pass. Additional64float workgroup storage
and one bounded local max reduction. AutoISO toggle still disables the owner.
Factory legacy default is unchanged for retained shader receipts; production
RHI explicitly chooses the protected variant. Native metering parity is OPEN.

Actual D3D12 GPU measurements:

| Input | Legacy | Protected |
| --- | --- | --- |
| Half black, half0.3 | .00547723/256samples | .30000003/128samples |
| Mostly black,32lit samples | .00027204/256 | .30000003/32 |
| Uniform night .0005 | .00049999995/256 | identical |
| Uniform .18 | .180000017/256 | identical |
| All black | .0001/256 | no measurement |

GPU errors0; tests rederive all10actual32B buffers through the production decoder,
assert exact legacy/protected WGSL and verify actual RHI opts in. Raw archive:
docs/evidence/exposure-black-tail-20261110/gpu.zip,4435B,
SHA256e04803ebf5e25084bcfe9b972141c2ec8d852ce48e9d1cae458e2564e1ad09ae.
This is NOT reloaded-user-image or whole-game FPS acceptance. Spatial-quarter
black rejection is not a percentile histogram; small isolated highlights or
camera framing can still affect adaptation. It does not add scattered sky
light to black terrain, remove the astronaut's unoccluded boundary estimate,
fix manual ISO's separate aperture coupling or NVIDIA33% compilation.
