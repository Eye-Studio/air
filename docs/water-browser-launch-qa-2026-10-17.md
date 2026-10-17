# Browser verified-launch QA

`env/browser/app.js` admits `verifiedWaterLaunch=1` only on an accepted loopback
precision-QA route, then passes an explicit bool through `createRHI`.
`rhi/webgpu.js` validates it before GPU acquisition and forwards it to the
existing shared pipeline capability. Ordinary/public startup remains false.
No shader algorithm, water packet, persistent setting or native default changes.

`tests/water-browser-verified-launch.test.mjs` executes the actual RHI factory
through the pipeline boundary and app QA/init prefixes. It covers default-off,
explicit booleans, malformed values, loopback and public/ordinary refusal.
Teardown fixture supplies the new default without changing lifecycle assertions.
Full clean-source Node:1111PASS/0FAIL/1skip,1112tests12.08s.

Runtime evidence belongs to the integrated pinned v31 candidate, not this
standalone source branch: same existing Chrome tab, HTTPS4200, fixed lake-surface
camera/waves12.5s, opt-in enabled. Dense bright/green stipple is greatly reduced
relative to saved default v29. Bottom witness is visible in BOTH variants;
the underwater camera aims skyward, so blue alone is not evidence of lost world.
Artifacts in primary `.air-agents/water-browser-launch-ab-20261017/`.
No full water, sustained FPS, native-current-mode or public-site acceptance.

Startup still about314s. Shader-cache sensitivity, repeated interfaces, arbitrary
underwater views, storms, grids and global default promotion remain open.
Do not reload the warmed QA tab merely to repeat these observations.
