# Air Landing And GROUND UI Release

Based on public ea06dff40057ecb6dda8449cb1fd5a95860545b9; renderer WGSL,
character and physics remain unchanged. Landing at / and game at /ground/.
Includes real scene/settings navigation, RU/EN settings, local licensed fonts,
scene-owned GPU compilation drain and removal of obsolete standard renderer
host code. Fresh landing/menu do not create a scene GPU owner.

Dual-entrypoint build-info schema1 declares five JS/CSS bundles and four exact
required UI images/fonts with full SHA256 and byte size. Build hashes copied
package bytes; HTTPS verifier checks both pages, all bundles and UI assets.
Legacy single-entrypoint manifests remain supported. Fixed allowlist rejects
missing/extra/unsafe asset paths before any runtime fetch. HTTP errors, altered
bytes and declared/streamed overflow have negative tests.

Candidate tests950total/949PASS/0FAIL/1SKIP. Assembly validator and diff-check
pass. Actual trusted HTTPS4196 Chrome4tab1570322170 tested landing -> menu ->
ordinary Lab, then full background pass readiness -> menu -> Settings -> close
-> landing with no captured console errors. Last atmosphere ready at
2026-10-14T21:06:28.585Z. Reflections, reflection shadows and analytic shadows
enabled; DOF and reflection blur off. Output1690x1104, internal845x552 through
pixelScale2 and upscaler. Full-ready HUD85-87FPS is unmatched observation, not
GPU timestamp, performance improvement, all-effects, M4 or 100Hz acceptance.

Cold compilation STILL takes minutes (directLighting60.619s,
glassLighting75.617s, glossyExpand50.908s). This release delivers the interface
and safe ordinary navigation, not the planned scene-driven renderer rewrite.
Optional driver compiles cannot be cancelled; navigation waits for owned work.
Glass-liquid has a separate host; its complete lifecycle remains open.
Exact GROUND logo/font fidelity and native parity remain open.

Runtime evidence saved in coordinator workspace .air-agents/ground-ui-compile-
20261015.json, ground-ui-lab-full-20261015.png and ground-ui-return-landing-
20261015.png. Public deployment must separately verify exact revision/pages/
bundle/assets plus actual public entry; no public result is implied here.
