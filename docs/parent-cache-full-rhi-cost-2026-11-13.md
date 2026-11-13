# Cached parent-local full-RHI result: rejected

The OFF QA candidate adds two RGBA32float textures at group2, retaining the
canonical pipeline layouts at groups0/1. No production registration or release.
Texture payload is 85,820,480 bytes; the packet identity and explicit CPU/GPU
budgets are checked before allocation. Cache dimensions alone are not identity.

Actual RTX3060Ti run: `.air-agents/parent-cache-full-rhi-20261113`.
Owned child23468 exited0 after436242.8563ms, all12states complete. Submitted
work completed before both cache textures were destroyed. Source checkout is
startup-priority-20261112/main65ef23297, authored Rocket pad512x320, not ordinary
browser FPS acceptance. Candidate pipeline creation API wall time was30.395s;
this is not a universal or cold-cache compilation measurement.

Coordinator independently checked all288 raw files and their recorded SHA256:
144RGBA and144HDR, including separate first-frame captures. Bytes match within
each state. Six ABBAAB cohorts have8warm frames then32measured frames each,
96samples per role. No change to quality thresholds or field/marcher caps.

| State | Canonical frame ms | Cached frame ms | Canonical atmosphere ms | Cached atmosphere ms |
| --- | ---: | ---: | ---: | ---: |
| view-ground | 6.291 | 13.369 | 3.080 | 10.224 |
| view-horizon | 11.141 | 12.845 | 1.638 | 3.408 |
| view-sky | 14.680 | 14.746 | .066 | .066 |
| sun10-ground | 25.887 | 35.979 | 20.382 | 30.343 |
| sun10-horizon | 20.906 | 27.460 | 10.617 | 17.039 |
| sun10-sky | 5.308 | 5.308 | .066 | .066 |
| sun0-ground | 2.818 | 2.818 | .197 | .197 |
| sun0-horizon | 90.636 | 89.063 | 53.608 | 52.691 |
| sun0-sky | 31.457 | 31.523 | .066 | .066 |
| sun-5-ground | 2.818 | 2.818 | .197 | .197 |
| sun-5-horizon | 13.763 | 13.763 | .131 | .131 |
| sun-5-sky | 12.517 | 12.517 | .066 | .066 |

Cost gate FAIL. Precomputing the rectangle scan is insufficient to recover the
baseline. This does not isolate texture bandwidth, registers or other overhead
as the cause. Do not promote, repeat unchanged, or perform blind bound/threshold
sweeps. Next work needs measured cost attribution, not another cache assumption.
The existing production performance problem remains open.

Retained archive: `docs/evidence/parent-cache-full-rhi-20261113/capture.zip`,
54,853,462 bytes, SHA256
`a38388345f53c41bd27d53dafcd2055483d90c021ed1b482e124b051a2a467de`.
Contains executed sources and receipts. Subsequent cleanup error-path fixes in
the runner are not qualified by this earlier successful-path GPU execution.
