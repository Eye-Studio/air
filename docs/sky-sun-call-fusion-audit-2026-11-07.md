# Camera And Volume Sun Call-Site Audit

Read-only source audit after the directional predicate's compiler gate failed.
This was the preimplementation audit. The later source candidate failed its
first compiler gate; see `docs/sky-sun-call-fusion-2026-11-07.md` for terminal
evidence. It is no longer a pending trial and has no runtime acceptance.

Current `ray-sky.js::getSkyColorInternal` calls `opticalDepthToSun` for the
camera; `ray-atmosphere.js::integrateAtmosphereSegment` calls it for12ordered
volume samples. A single static source call serving both phases may reduce
duplicated heavy traversal closure without removing any physical query or
introducing a pass/buffer. A compiler can still unroll or specialize it, so
one source call is not proof of one machine-code closure or faster compilation.

Independent audit found no matching implementation in the closed Sun
deduplication, camera-context producer, query-materialization/fusion, cooperative
Sky or wet/dry call-site experiments. This is a distinct source-shape hypothesis,
NOT authorization to repeat those methods under a new name.

Required source/numeric invariants before another hardware run:

- Preserve camera double bias (getSky origin plus opticalDepth's own bias) and
  volume single bias. Use original position/phase/quadrature expressions.
- Camera admission is z>0.5; volume admission is !(z<0.5). Exactly0.5 differs.
- Empty volume paths must still perform an admitted camera query. Do not always
  perform13queries: valid count can be0,1,12or13.
- Keep camera extinction betaR+betaM*0.35 separate from volume betaR+betaM.
- Preserve volume indices0..11 and original ordered scatter/transmittance
  reduction. No query deduplication, old-frame data or lower sample count.
- Keep full stage layout/order/source capability controls and unchanged unrelated
  stages. Validate actual generated call reachability, Naga, within-backend image
  and complete cost; retain an exact opt-out before ordinary registration.

Useful next step is a bounded reversible source-only builder/CPU policy tests,
not another large capture or immediate deployment. Full original goal remains
active. Existing current-source baseline/evidence remains the reference.
