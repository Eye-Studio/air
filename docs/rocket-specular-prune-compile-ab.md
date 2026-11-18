# Rocket specularLighting prune: D3D12 measurement

**Do not promote.** Removing two unreachable functions (5,514 bytes) did
not improve pipeline creation on RTX 3060 Ti in the observed runs.

The initial baseline probe took 94.06 s (warm: 0.47 ms). Keep it separate
from the partial counterbalanced series below. The Cursor job timed out
after the first four of six planned trials.

| Trial | Variant | First create, s | Warm recreate, ms |
| --- | --- | ---: | ---: |
| 1 | Baseline | 64.56 | 0.10 |
| 2 | Pruned | 68.17 | 0.09 |
| 3 | Pruned | 66.41 | 0.09 |
| 4 | Baseline | 65.79 | 0.09 |

Same dry Rocket fused single-point variant, D3D12 specular layout, and
`specularMain` entry. WGSL: baseline 84,827 bytes (`e04a0098`), pruned
79,313 bytes (`3ee0173f`). First creation here is not proof of a
driver-cache-cold run. No frame timing, image parity or native acceptance.

Raw series: worker `rocket-specular-prune-compile-ab-f7d41403`,
`.air-agents/rocket-specular-prune-compile-ab-20261118/raw-trials.ndjson`.
See [source and Naga checks](rocket-specular-reachable-prune.md).
