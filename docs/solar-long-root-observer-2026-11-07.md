# Two Actual Long Volume Roots

## Result

Previous a2146ae14 made progress by locating two historical1024-step pixel
maxima. This continuation observes their termination in the actual post-wrap
b223 capture, not a new shortened solver or ordinary rendering variant.

Actual owned child29980 exited1 in31.629s on RTX3060Ti/Vulkan. Two independent
restored-input checked outputs are byte-identical, finite, SHA:
`01df2160b4c0acaad1788b411e6850f1ef9b1e7e06c986bb497d6ddea1d41f53`.

| Pixel | Steps | Volume Sample Index | Termination | Fixed Steps |
| --- | ---: | ---: | --- | ---: |
| 236,256 | 1024 | 0 | budgetExhausted | 0 |
| 559,453 | 1024 | 0 | budgetExhausted | 0 |

Both selected longest volume sample-to-Sun roots exhaust the unchanged budget
on the FIRST of12 atmospheric samples. This resolves the prior ambiguity that
a1024th iteration could have returned normally.

Zero fixed steps means ONLY that no bounded, nonretry transition simultaneously
preserved the exact bits of t and all four trace components. It does NOT prove
forward progress, rule out cycles, or establish a stationary-state witness.
No early-miss/stagnation guard is justified by this result. In particular, the
historical guard discussed in `docs/ordinary-earth-cost-2026-11-03.md` remains
unaccepted; its already completed synthetic/component gates are not repeated.

## Implementation And Invariants

`tools/solar-long-root-observer.mjs` pins the COMPLETE original b223 capture,
Solar f811fd5d... and Compose d337a1ca... sources. It instruments existing root
returns with invocation-private classes and counters; tags the exact atmosphere
loop sample around its unchanged `opticalDepthToSun` call; and selects the
longest observed volume root at each of the two explicit pixels.

All original root arithmetic, calls, returns, budgets, scene/resource bytes,
other three stages and grouped tile schedule remain at source level. No new
bindings, buffers, dispatches, barriers, GPU queries or ordinary registration.
Unused compact-record fields hold exact integer packets, after rejecting
ordinary downstream consumers. Compose intentionally replaces color output
with `(steps, sampleIndex+1, class, fixedSteps)` at eligible targets, zero
elsewhere. This diagnostic is NEVER an image-quality or timing candidate.

`analyzeSolarLongRootObserver` accepts only the fixed owned788x559 packet,
zero non-target words and exactly representable positive integer channels.
It rejects fractional/nonfinite/out-of-range/missing/impossible statuses.
It explicitly reports `rootArgumentsCaptured:false` and no acceptance.

## Verification And Evidence

```text
node --test tests/solar-long-root-observer.test.mjs tests/relief-tile-work.test.mjs tests/relief-tile-work-evidence.test.mjs
node tools/solar-long-root-observer.mjs .air-agents/relief-wrap-217-20261106.airspc FRESH.airspc
```

17 focused tests pass/0skip, including source reversibility, target/status
mutants, original metadata/payload preservation, actual Naga Solar/Compose,
and retained GPU packets/source reconstruction. Independent read-only review
found no bugs or false claims. This is not the full test suite.

Diagnostic capture SHA:
`10fd2a31ce8cd645c897f91f2b5f39af66aa3db07d5937bc971f97397b1a216d`.
Same EXE1fbfebb7... as the tile profile;2 repeats/0reheat/optimized shader mode,
ordinary Vulkan replay plus image dumps, no stage profiling. Existing owned
6GiB Job/120s wall/256MiB output cap, hidden child, no clock/counter/security
policy change. Cleanup errors empty; all owned processes terminal.

Raw source pair, logs, owner receipt, integer image and report are retained in
`docs/evidence/solar-long-root-observer-20261107/`. Raw report SHA:
`dbb9cf2148c6e4952ff53de4a3d0934f5e3edd2f102a1ecf1cd6f24fc01a79d9`.
Exit1 is expected because publication is diagnostic:1723871 halfword differences
from the original browser color reference,0nonfinite. Strict failure remains;
this must NOT be confused with the ordinary460-difference native baseline.
Neither instrumented GPU time nor pipeline wall is a speedup/cold-build result.

Next capture exact root arguments and progression/state for sample0 at these
two callers, preserving the existing full-reference path. Arguments and a
causal cost intervention are NOT done here. No ordinary rendering change,
FPS improvement, native/browser parity acceptance or deployment. Goal ACTIVE.
