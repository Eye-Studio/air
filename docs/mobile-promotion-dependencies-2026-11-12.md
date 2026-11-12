# Mobile Promotion Dependencies

Read-only audit of355e83811, parent48c4b975e, versus selected main. This is not
a new launch/build test. The mobile commit is preserved in research ancestry,
not promoted to main. A blind cherry-pick is not an established safe port.

Renderer changes assume research PostDofInput/extended write_post_uniforms,
fog/plume ownership and frame-graph APIs. Coordinator confirmed PostDofInput is
absent from origin/main with git grep. pro_transport also assumes research
execution ordering. Android's guarded aggregate-load/store workaround requires
the exact dry Lab384-byte compact five-stage Specular graph and exact generated
helper expressions; inspect generated main graph before enabling it there.

Keep iOS staticlib/Jolt archive bundling, UIKit scene attachment ABI and host
project together. Keep GPU-loss mailbox, renderer admission guards and one-shot
App recovery together; the compiler workaround alone is not safe loss handling.
Existing main packaging/fonts do not imply these renderer contracts exist.

Evidence is explicitly historical in the commit's docs:
- ios-device-first-launch-2026-11-11.md: two physical iPhone menus; Air rendered
  Lab. Other scenes, sustained performance, thermals and simulator unqualified.
- mobile-menu-frame-generation-2026-11-11.md: Adreno810 finally rendered Lab,
  but reported2–3FPS; other scenes/performance unqualified. Device loss recovered
  to menu without panic in a bounded run, not proof against driver SIGSEGV.
- iOS generated frames are approximate camera-image translation, not real
  rendered FPS, optical flow, depth-aware reprojection or object interpolation.

Next port must scope these dependencies explicitly instead of merging the
research tree or treating physical first launch as full mobile readiness.
No user-device changes, build, GPU job or new mobile acceptance during this audit.
