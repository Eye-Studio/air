# Reconstructed Indirect Evidence

Offline, lossless archive of three completed fixed-primary D3D12 experiments
and two non-passing appendices. `index.json` retains original report bytes,
pin maps, executed WGSL/JS, inputs, outputs, coverage, controls and timestamps.
`final` is the accepted executed candidate, not a quality/default admission.

| Generation | Exact Median ms | Complete Candidate ms | Status |
| --- | ---: | ---: | --- |
| prefallback / GPU2 | 38.469632 | 11.370496 | Historical: 84 missing-GI pixels; no 80m guard |
| fallback / fallback-1 | 34.930688 | 16.187392 | Historical: 84 exact fills; no 80m guard |
| final / fallback-final-2 | 34.963456 | 16.318464 | Exact fills plus canonical 80m eligibility |

Each median is independently reduced from six warmed raw timestamp pairs per
role, with alternating role order and identical per-role output bytes. These
are component timings, not ordinary game FPS or a cold-start benchmark.

## Raw Acceptance

- All generations: 40,960 even/even sparse RGBA pixels bitmatch exact transport;
  zero-RGB base inputs authenticate and every output preserves F16 alpha bits.
- Historical fallback: 84 coverage-zero pixels bitmatch the full exact result;
  all other 163,756 pixels bitmatch GPU2 reconstruction.
- Final coverage: `[84,40928,122700,128]` for missing/direct/interpolated/bypass
  provenance. Every zero-code pixel is exact-filled. Mask codes remain provenance,
  not a claim that those pixels were interpolated successfully.
- The F32 metric-depth input independently identifies 163,408 stable-domain
  pixels, 432 range-boundary pixels and 128 receivers at/above 80m. Stable-domain
  masks agree with GPU2; stable nonzero-code output agrees bitwise. Far receivers
  are coverage 3 and exact base. The former global-prior-mask equality is invalid
  across this intentional eligibility fix.
- All/floor/house/other energies and L1 differences are reconstructed from half
  outputs and material identity, not report acceptance booleans. Final total
  relative energy error is about 0.1831%; spatial L1 remains about 21.6%.
- Raw controls independently recover constant-radiance plane energy, eight
  thin-depth holes, 64 poisoned-source holes, and final distance-limit bypass.
  All four final controls have zero maximum error for this fixture.

## Failed Generations

`failure` preserves GPU1's reserved-`target` WGSL and parse diagnostics. No
successful report existed; newly created archive hashes are not report pins.
`priorFailure` preserves fallback-final-1's post-dispatch obsolete global
coverage-equality assertion failure. This was a QA-generation guard failure,
not evidence of a GPU crash. Neither appendix is marked passing.

Final2's executed owner includes the CPU-only full-resolution preflight addition.
Earlier sources stay separately archived and are not retroactively reexecuted.
Shader source changes between the first successful fallback and final2 are
limited to the canonical `metricT >= 80` eligibility guard.

Verify with `node --test tests/reconstructed-indirect-evidence.test.mjs`.
Tamper tests reject corrupted blobs, unsafe paths, missing artifacts, poison,
alpha/coverage/sample changes, unfilled holes, altered prior pixels, timestamps,
statistics and removed distance bypass, including reauthenticated mutations.
The archive reuses primary/staged/sampling sibling gzip blobs by hash. No new
GPU execution, build or full suite is performed by the packer or these tests.
Moving camera, temporal/image quality, native parity and default activation
remain unaccepted. Terminal exit codes/wall times are coordinator observations,
not independently established by these report artifacts.
