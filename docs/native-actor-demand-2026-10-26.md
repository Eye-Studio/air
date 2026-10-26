# Native Scene Actor Demand

## Source And Invariants

`native/src/gfx/ray_init.rs` defines `WarmupRequest { profile, actors }` and
`SceneActors::{None,Astronaut}`. A request controls texture-family demand,
progress rows and whether NativeCharacter::new runs at all. With None, no
character asset decode, pose/BVH construction or separate character raster
pipeline is requested. Required binding slots still receive neutral1x1 maps;
the shared ray WGSL/ABI is unchanged, not a new actor-free shader permutation.

`native/src/gfx/textures.rs` adds explicit `character` demand. Existing
WORLD/LAB/CHARACTER_ONLY/ALL constants retain character=true compatibility.
WORLD_ONLY and NONE omit it. NONE tested against a nonexistent project root
performs no asset I/O. All four neutral character maps match SceneTextures::minimal.
Upload formats, slots and sampler ABI remain unchanged.

`native/src/gfx/renderer.rs` now keys base readiness and optional-worker results
by the complete WarmupRequest, not just ShaderProfile. Same WorldDry shaders
are not proof that an old astronaut resource result satisfies an actorless
request. A changed request drops previous graph/targets/character and invalidates
readiness; an old result is discarded, and queued work starts only after the
existing worker finishes. No new parallel compiler or forced driver cancellation.

`load_scene` preserves existing astronaut behavior. The explicit
`load_scene_with_actors` API, with SceneActors reexported by gfx, is available
for the upcoming native Rocket/glass game owners. No unfinished Rocket menu
card is exposed merely to exercise this API.

## Verification

`native/src/gfx/ray_warmup_gpu_tests.rs::actorless_native_warmup_gpu` executes
the real background loader on NVIDIA RTX3060Ti with Vulkan and DX12/DXC.
For the same WorldDry profile, actorless and astronaut requests both complete;
character owner and progress row exist only for the latter. Every queued row
reaches ready with retained timing; result request equals original request.
The production Pro graph then renders a13x9 emissive sphere/environment frame
with actual uploaded textures. HDR pixels are finite/nonzero and byte-identical
between the two unused-actor-demand variants; no GPU validation errors.
No screenshot or ordinary game image/FPS acceptance is inferred from this gate.

Explicit GPU command (after the project's native toolchain setup):

```text
cargo test --offline --manifest-path native/Cargo.toml --bin gl-native --features native-jolt actorless_native_warmup_gpu -- --ignored --nocapture
```

Set AIR_GPU_BACKEND=vulkan or dx12; DX12 may use AIR_DXC_DIRECTORY pointing to
the SDK x64 directory containing dxcompiler.dll AND dxil.dll. Logs:
`.air-agents/actorless-warmup-vulkan-final.log` (10.62s total),
`actorless-warmup-dx12-final.log` (22.61s total).
These are sequential warmup runs with32px texture caps, not controlled cold-cache
startup comparisons or full optional-pass/FPS measurements. Texture CPU decode
still costs seconds; this change does not claim to solve every compile bottleneck.

Full native108PASS/22ignored; all-target check PASS. All four profile request
combinations and requested/omitted texture families have CPU tests. Joint game
and native Rocket physics gates from the prior milestone remain passing.
Serial full Node suite1503total/1488PASS/15skip/0fail,15.51s; log
`.air-agents/actorless-warmup-node-final.log`.

## Scope And Handoff

Cursor bounded workerf9e8cad8 completed49.597s, one allowed textures.rs file,
exit0/no violations/no retries. Source-only report reviewed and integrated with
apply_patch. Coordinator owns warmup/renderer contract, GPU execution/tests and
acceptance. This is not native Rocket session/menu/control/rigid/plume/follow
delivery; those integration gates remain next and all full-goal gates stay active.
Changing actor demand currently rebuilds the base graph even for the same profile;
future pipeline reuse must preserve the stricter resource/readiness key rather
than incorrectly treating profile equality as full content readiness again.

User explicitly authorized exiting the existing public Rocket tab1570324372 to
the GROUND menu. Actual UI click confirmed https://airengine.tech/ground/ scene
selection. Other tabs/native window/HTTPS server/dist were not changed; no
production deployment or app restart was made for this native-only step.
