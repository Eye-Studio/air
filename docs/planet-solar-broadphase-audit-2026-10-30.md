# Planet Solar Broadphase Audit

Independent Codex source review, no code changes or GPU-performance claim.
Audited shader files in the release snapshot match bc7877c9; inherited Git
HEAD still belongs to the surrounding dirty development worktree.

`opticalDepthToSun` uses the generated scalar `intersectGravityBodyDistanceHit`.
`intersectGlobalReliefDistance` already rejects against the composed maximum
relief shell before any point/fine/global trace samples. The bound includes
fine/actor-point/camera-point expansion, not just the coarse ETOPO maximum.

Do not move this rejection above the entire body query: independent explicit
binding-16 terrain patches are not enclosed by binding-18's relief bound.
Their own AABB traversal remains necessary. A universal rejection would need
a same-generation enclosing bound for both domains and conservative arithmetic,
not an unverified host constant or a repeated header-cache trial.

Counterexample to a coarse-only radius: R=100000 m, coarse maximum=100 m,
point maximum=200 m, origin=(-1000,100150,0), direction=(1,0,0). The sphere
discriminant for the coarse shell is -10012500; for the composed shell it is
+10017500. A point surface at height150 m can block at t=1000 m.

Relevant implementation: `shaders/webgpu/global-relief.js`,
`shaders/webgpu/ray-intersections.js`, `engine/terrain/{global,fine,point}-relief.mjs`
and `rhi/webgpu-scene-buffers.js`. No new optimization was established. Next
decisive task remains measured full-feature specular-stage attribution.
