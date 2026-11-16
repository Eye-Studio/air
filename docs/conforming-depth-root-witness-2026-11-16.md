# GPU ordered-root witnesses at the terrain horizon

Eight archived pixels were evaluated using the recorded production WGSL camera
ray functions, source packet and uniform words. Original scalar successful
controls matched all4 recorded nonnegative distance bits before seed execution.
The seeded ordered solver preserved those4 hit bits with914,915,966,997 steps.
The other4 rays were still PENDING at1024 steps;0 were completed misses.
Thus their old scalar negative sentinel cannot be called physical sky.

GPU field evaluations at the recorded depths, using identical GPU ray bits,
gave canonical residuals0.049530,0.049683,0.049957,0.049774m against the explicit
0.05m tolerance. Corresponding mesh residuals were-0.348053,+0.462952,+0.506042,
+0.472473m. Transition mesh residuals were-0.400848,-0.600952,-0.121948,-0.118408m.
These agree closely with the separate F64 witnesses, but still do not certify
mesh roots, continuous geometry error or absence of earlier intersections.

## Execution And Retained Failure

First owner24988 exited1 after6865.982ms: scalar and seed controls passed, but
saving the independent field output collided with the input `field.bin`.
This is an actual harness IO defect, not a GPU failure. The failed directory
remains unchanged. Output names now use `output-<kind>.bin`; a regression test
guards disjoint names. The corrected owner11688 exited0 in5598.393ms, with
empty GPU/cleanup errors and fenced buffer destruction. Deadline remained90s.
Eight tests pass including Naga validation of all3 actual-source programs.

Compact actual receipt: `docs/evidence/conforming-depth-root-witness-20261116.json`.
Raw outputs/source remain in both original owned directories. No RHI/frontend
or network acquisition, CPU source queries, restoration or preparation occurred.
There were16 bounded root invocations and12 independent GPU field samples;
internal root field-call counts were not instrumented. This is not a frame-time
benchmark or universal scalar-context equivalence proof.

## Next Step

Continue only the4 saved pending states with one bounded canonical-order tail,
keeping completed controls unchanged and preserving source/frame/ray/epoch.
Do not start at mesh depth, relax tolerance, rerun the prefix or turn pending
into sky. A completed tail would qualify these witnesses only, not activate
mesh hits or establish whole-game performance. Implementation remains QA-only:
`tools/conforming-depth-root-witness-gpu.mjs` and its helper.
