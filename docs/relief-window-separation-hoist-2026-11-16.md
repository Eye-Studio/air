# Relief Window Separation Hoist

Status OFF, source/Naga qualification only. No GPU or performance acceptance.

The v4 point-pair trace sample recomputes whether actor/camera supports are
separate on every march step. This depends on read-only descriptors, planet
radius and point frame, not the sampled position/direction/time. The candidate
`shaders/webgpu/relief-window-separation-hoist.mjs` computes that same expression
once per admitted root ray and passes its bool to a cloned trace-sample helper.
No private-global cache or persistent state is added.

The original sample helper and all other functions stay byte-identical. The
root's steps, bounds, retries, tolerances and return semantics are unchanged.
Descriptor reads occur only after existing header, shell and ray-length checks;
the new helper returns false before v4-only descriptor reads on other versions.
All uniforms/storage must remain immutable for a dispatch. This is not a
precomputed host authority or permission to skip invalid/missing relief.

Three CPU tests verify source preservation/call placement/drift rejection.
Independent static review found no actionable issue under immutable bindings.
Eight full Direct modules (line lights on/off) pass native Naga validation.
Exporter: `node tools/export-relief-window-separation.mjs ABS_NEW_OUTPUT ABS_VALIDATOR`.
The first exporter attempt omitted maxSpheres and correctly failed Naga on
`array<Sphere, undefined>`; fixed export explicitly supplies32. No GPU executed.

Actual v1/v2/v3/v4 root parity, overlapping/separate window fixtures, boundary
cases, full frame/cost and native/backend acceptance remain open. Do not claim
an FPS/compiler improvement or activate from source validation alone.
This is distinct from the previously rejected private point-statistics memo
and grouping-only light variants; do not repeat their unchanged probes.
