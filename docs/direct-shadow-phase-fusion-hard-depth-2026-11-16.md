# Hard-Mode Fused Query Depth

## Changed Candidate

The first point-terrain fusion candidate failed the fixed cost gate; see
direct-shadow-phase-fusion-point-cost-2026-11-16.md. This candidate changes
dispatch depth only: fused directShadowQuery uses Z1 when the uploaded F32
shadow mode is below .5, otherwise retains Z5. It changes no shader source,
sample positions/counts, root solver, tolerances, scratch ABI or material.
Headlamp mode .5 already needs four samples, so it must NOT select Z1.

Rules must be bound to the actual admitted legacy/fused source graph, not a
manifest that merely claims a known layout. Rebuilding the known transform
checks producer policy and module/catalog/schedule identity before creation;
per-frame depth selection is a small immutable rules lookup. Nonfinite values
retain full Z5; modes rounding to .5 in F32 also retain Z5. Forged rules or
unsupported source/layout fail admission rather than selecting reduced depth.

## Frozen Protocol

The new phase-fusion-hard-depth-cost route retains the previous mandatory
ready HTTPS point source, two roles, 8 modes, 12 warm + 28 steady frames per
role/mode, raw outputs/timestamps and source-off witnesses. The baseline is
still legacy lanes, NOT ordinary rendering. Candidate actual dispatch depths
must be recorded and independently verified. The same five <=1.05 GPU ratio
gates apply without adjustment; no frame discarded and no unchanged rerun.

Source admission/unit checks must precede the first actual run. A successful
run is not cost acceptance; output equality and raw timestamp replay are
separate. Actor, Rocketv4, complete RHI/frame, browser/native, startup and
ordinary-renderer parity remain open even if this narrow gate passes.

## Actual Result: Narrow Cost Gate Passed

One owned child9624 exited0/113.558s, deadline not expired, GPUerrors0.
Ready resident point-v3 packet11833716bytes, same scene and protocol as above.
All640 warm/steady Direct F16 outputs match across roles. Every candidate
launch is retained:20480 dispatches, including2160 query launches at Z1 and
3600 at Z5. Reconstructed tile/stage order and archived packed F32 uniforms
independently reproduce every dispatch argument. All shader module bytes
rebuild unchanged; only the scheduling policy differs.

| Mode | Legacy steady median ms | Candidate steady median ms |
| --- | ---: | ---: |
| 0 | 19.791872 | 18.481152 |
| .5 | 24.444928 | 23.134208 |
| 1.5 | 24.248320 | 23.003136 |
| 2 | 26.738688 | 25.165824 |
| 2.5 | 22.151168 | 20.643840 |
| 3 | 11.468800 | 10.289152 |
| Headlamp off | 13.959168 | 12.517376 |
| All local off | 3.670016 | 1.966080 |

All eight modes pass the SAME five <=1.05 gates, including inclusive tails and
warm maximum. Hard-mode median improves6.62% versus legacy lanes in THIS run.
The policy is inactive at .5 and above; improvements there cannot be attributed
to reduced depth. The previous fixed-depth failure remains retained, not
repinned or overwritten. Baseline first warm frame~166ms favors candidate's
warm-max ratio, not a balanced cold-start comparison. Timestamp quantization
remains65.536microseconds. New query API wait7.701s is not a portable compile
speed guarantee; its source is unchanged from the previous experiment.

Independent worker review and raw archive verification found no concrete
false acceptance. `tests/direct-shadow-phase-fusion-hard-depth-evidence.test.mjs`
replays all images/timestamps/launch depths, source-off witnesses, actual
packet version and every pinned source. The previous rejected archive remains
required and its failed summary is checked explicitly.

Delta archive `docs/evidence/direct-shadow-phase-fusion-hard-depth-20261116.zip`:
290164bytes, SHA-256
`cff64c018dca56faa0be55eedcf1cc7f3d51c0b7ff548db93c2ba8fa7e818bf4`.
1346 files use648 new content-addressed blobs; unchanged blobs reference the
authenticated previous point-cost archive. No duplicate 11.83MB packet or
identical frame payloads are stored again.

This is NOT activation, ordinary-renderer parity or game FPS acceptance.
Next compare the changed policy against ordinary Direct rendering in the
actual RHI, then qualify actor and Rocketv4/motion/platform coverage. Do not
repeat this unchanged frozen cohort or call higher-mode gains a hard-depth fix.
