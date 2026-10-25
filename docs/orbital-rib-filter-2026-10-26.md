# Periodic Orbital Rib Glow Filter

## Shared Implementation

`shaders/webgpu/ray-intersections.js` now uses two pure WGSL helpers from the
same browser/native source. No new passes, buffers, uniforms or scene dimensions.

`orbitalRibPeriodicCoverage` convolves the existing authored Gaussian GLOW
marking (sigma0=3*.18=.54m) with a Gaussian pixel footprint. Combined sigma is
sqrt(sigma0^2+footprint^2). Its amplitude includes sigma0/sigma, and all periodic
images at100m spacing are represented. For sigma/spacing<.25 three spatial
images suffice; otherwise five Fourier harmonics via Poisson summation; at
very broad footprints the conserved mean sqrt(pi)*sigma0/spacing is returned.
No14m footprint cap, no constant-peak energy inflation. The broad-footprint
branch precedes squaring to avoid overflow. Work is bounded independently of
the number of ribs or view distance; no per-rib trace loop was added.

`orbitalRibArcFootprint` differentiates arc=R*atan2(z,R+x) in the camera-local
orbital frame. With gradient g, normalized ray d and surface normal n, the
ray/surface Jacobian is g-n*dot(g,d)/dot(n,d). Preserve the denominator SIGN;
only magnitude is floored at1e-5 near tangency. Multiply by the existing world
pixel sigma. `orbitalTubeHoopGlow` transforms both direction and normal into
that frame before calling the helpers. Tint, grazing multiplier and220..300m
near-geometry handoff remain unchanged. Near rib intersections, normals,
shell/collision dimensions and actor placement are untouched.

This normalizes a pre-existing Gaussian lighting/marking model, NOT exact
rectangular rib geometry coverage/occlusion. The authored glow width is not the
actual rib's axial metal width. Primary pixel-angle estimate is also reused on
secondary paths, not a full propagated refracted/reflected ray differential.
Do not declare all geometry AA, temporal motion, physically lit rib materials or
glass transport solved by this patch. Those remain full-goal requirements.

## Independent Numerical Evidence

Codex Maxwell owned `tools/orbital-rib-filter-fixture.mjs` and
`tests/orbital-rib-filter.test.mjs`; coordinator integrated/reviewed, added actual
call-site/historical-projection tests and implemented native GPU execution.
Agent closed, no recursive delegation or paid retry. The fixture extracts the
actual two assembled WGSL helper bodies/constants; expected data is computed
after f32 input narrowing with a separately converged f64 lattice/Fourier sum.
Footprint reference also checked against ray-plane finite differences.

Actual `orbital_rib_filter_matches_reference_gpu` on RTX3060Ti Vulkan AND default
DX12: each16864cases/67456channels finite and within tolerance; eight2048-point
GPU phase integrations retain the authored Gaussian mean at all footprint scales.
Poisoned output and error scopes checked before numerical acceptance.
Coverage tolerance2e-6+2e-5*abs(expected); footprint tolerance.002*max(1,abs(expected));
composed coverage5e-6+.002*abs(expected), allowing propagated near-grazing f32
error. GPU integrated mean tolerance2e-5 relative. Cases cover seams, positive/
negative phases, branch thresholds, distant mean and both signs of grazing.
The old constant-peak14m model fails the independent energy control by>20x.
This pure-helper DX12 result does NOT resolve native DX12 final Output failures.

Existing historic world/reflection shader hashes were NOT repinned. Test-only
`tests/helpers/orbital-rib-filter-history.mjs` inverts exactly this approved delta
to check every other historical byte; each new helper and the changed glow body
has a semantic hash gate. Mutation controls reject changed filter bodies and
retain unrelated source changes for the original independent pins to catch.
No legacy renderer or selectable alternate shader was shipped.

## Actual Images And Limits

Reused Chrome3 QA4445 on LAN HTTPS4173, viewport1689x1275. Candidateb4396bdf07
ordinary Orbit reached full Glass/Specular/Atmosphere ready with actor, ring and
atmospheric limb visible. Then fixed `qa=orbit-inside`, cameraR-20/0/50 aimed
atR-20/0/1050, FOV70, time12.5/daylight, temporal blend0/DOFoff/framegenoff.
Candidate image has continuous fading ribs rather than the old bright sampled
starburst at the vanishing point. Errors[] checked; this is visual evidence,
not a pixel-identical framebuffer or all-camera/motion acceptance.

Reverse control c1ef2a28ed restored ONLY the former three-line Gaussian body;
same fixed QA pose/time/settings showed the bright dotted/starburst pattern
again. Unused new helper declarations remained. Accepted body restored before
final build42b8976402; no old formula is left in the production route.
Final B2 image again confirmed continuous fading rings and errors[]. Its115
samples measured GPU111.35ms/Glass92.80ms/RAF about1005ms; these remain contested
measurements, not an FPS improvement. QA returned to scene menu; the menu AX
state was independently rechecked on the next continuation without restarting
the user's flight. Previous288533f0 public delivery was verified by exact clean
revision and bundle/UI asset bytes before this patch's publication.
No successful FPS claim: RAF was about1005ms despite visible/focus reporting,
old/control full GPU111.41ms (53samples) versus candidate112.20ms (120samples),
Glass93.06/93.59ms. These are not matched120sample exclusive-device benchmarks.
BackgroundSkip0 confirms the newly added host background cap was not causing
that RAF interval. Preserve prior GPU contention caveats and pending permission
before resetting user's public Rocket4372. Native MENU5524/server15260 preserved.

## Checks

`node --test tests/orbital-rib-filter.test.mjs`9pass. Full `npm test`1410total,
1395pass/15skip/0fail. `node native/tools/validate-pro-passes.mjs`assemblyPASS;
native build validates active generated WGSL via Naga; all-target native Jolt
CheckOnlyPASS. Actual Vulkan/DX12 test invoked with configured toolchain using
`cargo test --offline --manifest-path native/Cargo.toml --bin gl-native
--features native-jolt orbital_rib_filter_matches_reference_gpu -- --ignored
--nocapture`. Logs `.air-agents/orbital-rib-filter-gpu.log`,
`.air-agents/orbital-rib-filter-final-js.log`, `.air-agents/orbital-rib-filter-check.log`.
Web build/diff check pass. No native ordinary-window rebuild/runtime visual
acceptance, M4, Metal or XR performance implied. Full goal remains active.

## Publication

Runtime commit de3bbc42bb8a0b96a01f57b370991b32736d429b pushed to main and the
release branch. Clean LAN HTTPS4173 manifest confirms that revision/dirty=false;
existing server reused, no native restart. Deploy40240229805 completed success.
`node tools/verify-web-release.mjs https://airengine.tech/
de3bbc42bb8a0b96a01f57b370991b32736d429b` passes exact public clean revision,
landing/game references, hashed bundle contents and all four declared UI assets.
Initial verification caught the preceding288533f0 before deployment completed;
it was not reported as successful delivery. User's Rocket4372 is unchanged.
Same QA4445 then opened the public menu and ordinary Orbit. Real compiler logs
reached Glass/Specular/Atmosphere ready; final image shows actor, ribs, stars and
atmospheric limb, console errors[]. HUD1..7FPS remains unacceptable and is not
an isolated benchmark. QA returned to public menu and AX confirmed the scene
was gone. This startup check does not replace the fixed-view local reverse
control or prove all orbital geometry/optics/performance requirements.

Next bounded source audit: Cursor glass-expand-cost-audit-20261026-v1-cdd2e8c8,
165.61s/exit0/no edits or violations, correct isolated HEADde3bbc42. Coordinator
review confirms compactOpaqueGlassTransport stores identical resolved Hit in
parent.resolved and parent.leaf.hit. Candidate: remove duplicate96B from each
dry parent and retarget Compose reads, retaining pathDist/skipAtm, miss resolve,
all optical legs and full/water path. This could reduce1392B to1104B per pixel;
it is NOT implemented, validated or an accepted speedup. Require actual compact
oracle GPU comparisons with poisoned/reused scratch and omission controls,
plus ordinary image and A/B/A timing before promotion. No further paid retry.
