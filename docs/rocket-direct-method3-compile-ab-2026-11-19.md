# Rocket Direct Lighting compile A/B

QA branch only; no renderer defaults changed. Probe: `f64a1ac4c`.
Windows, Dawn Node 0.6.2, D3D12 driver 32.0.16.2114,
non-fallback NVIDIA GeForce RTX 3060 Ti. Both arms share the exact three
Direct Lighting bind groups and the same device.

| Arm | Source bytes | Shader module | Compilation info | Compute pipeline |
| --- | ---: | ---: | ---: | ---: |
| Generic | 86520 | 22.75 ms | 0.93 ms | 61.544 s |
| Method 3 | 76568 | 21.72 ms | 0.13 ms | 6.229 s |

Both pipelines validated with no diagnostics or uncaptured errors. The
observed pipeline creation wall time was about 9.9x lower. Generic ran first,
candidate second; driver cache was not controlled. This is not a browser
startup, cold-cache, encode/dispatch, image, or frame-time measurement.

Reproduce with the existing local Dawn Node module:

```text
node --test tests/rocket-direct-method3-compile-ab.test.mjs
node tools/rocket-direct-method3-compile-ab.mjs --admit-compile-ab <ABS_WEBGPU_INDEX_JS> --deadline-ms 480000
```

Next gate: compare dry Rocket Direct HDR and frame-time on the same RHI using
ABBAAB; both median and p95 ratios must be <= 1.05. The earlier combined
specialization missed the p95 gate (+9.375%); this compile-only result does
not override it. Browser source identity and ordinary scene startup still
need separate validation.
