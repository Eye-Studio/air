# Production Glass Solar Compilation Probe

## Method And Source

`tools/glass-solar-production-probe.mjs` invokes the actual browser Pro owner
with a recording device to capture its unchanged WGSL, entrypoint and explicit
pipeline layouts. Each source must equal the independently generated manifest
file. No geometry, atmosphere, sky, cloud or lighting function is stubbed or
rewritten. Authored sphere capacity comes from engine/world.js (32 currently).
Profile: worldGeometry/globalRelief/lineLighting ON, dry primary transmission,
cloud transport OFF, no separate sky stage. RHI group binding counts19/6/2,
including dynamic tile uniform; required storage buffers8/textures6.

`tests/glass-solar-production-compile-gpu.html` compiles baseline, visibility,
solar sequentially on one real device. It checks SHA256 before use, records
module diagnostics separately from async pipeline creation, captures validation
and device errors, and destroys the device afterward. It DOES NOT dispatch a
scene or allocate transport scratch. No timeout cancels a long driver compile.

Generation: node tools/glass-solar-production-probe.mjs
.air-agents/<fresh>.json. Serve beside the page as
glass-solar-production-probe.json on the existing trusted HTTPS origin.
Two focused tests passed, including actual Naga of all three real modules.

## Observed Result

Chrome/NVIDIA Ampere; separate adapter.csv identifies RTX3060Ti driver617.42.
Evidence under docs/evidence/glass-solar-production-2026-10-30/ contains complete
DOM report, exact source hashes/layout metadata, console and screenshot.

| Module | Bytes | Module Diagnostics | Pipeline Creation |
| --- | ---: | ---: | ---: |
| baseline | 88402 | 18.7ms | 147850.1ms |
| visibility | 72467 | 13.9ms | 26322.8ms |
| solar | 74277 | 14.0ms | 84764.9ms |

Split pipeline sum111087.7ms vs baseline147850.1ms (~24.9% lower observed).
Longest split stage84.8s is still unacceptable as a one-second target. Module
diagnostics are milliseconds while driver pipeline creation takes seconds;
neither shader download nor a WGSL syntax error explains this measured delay.
All modules/pipelines ready, diagnostics/errors empty. Source hashes are recorded
in probe-metadata.json and report.json; fixtureSHA256 is
F7549EF5C4CFEB70642F3110C09D8B35B3ED1D9DEFE13E21067AE9043F0276B3.

This is ONE sequential observation, baseline first. Driver cache, CPU clocks
and order are uncontrolled. It is not universal cold compilation, whole-game
startup, FPS, runtime transport equality or native driver evidence. Do not
attribute a precise gain to every GPU or repeat it merely to obtain a preferred
number. The earlier controlled numeric GPU gate is a different test.

The browser tool reset interrupted observation after visibility, but the same
tab retained the completed report. It was recovered WITHOUT reloading/repeating
the compilation. Device already destroyed by the page. Later menu navigation
found the old HTTPS listener/session absent. This did not invalidate the
already-completed, saved shader report.

## Decision And Next Gate

Retain defaultOFF split; production compilation succeeded and the observed
result supports evaluating complete-graph overhead/images next. No default
promotion, main push or deployment. Nested MISS sky/optical-depth cost remains.
Do not claim that adding a pass alone solves NVIDIA startup or Earth FPS.
Prepare a selective clean candidate on main95 for actual scene comparison,
without importing unrelated private experiments. Local TLS renewal is separately
tracked in docs/local-https-renewal-2026-10-30.md.
