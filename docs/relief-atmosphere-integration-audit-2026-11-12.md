# Full Atmosphere Integration Gate

Source audit and independent Popper review, NOT activation or new GPU timing.
The actual capture in atmosphere-query-samples-2026-11-11.md contains174572Sun
queries/frame;273published rays are a bounded sampling fixture.12077interval
queries for273rays cannot be represented as full-frame cost. A naive work-count
extrapolation is~7.72million interval evaluations, not a GPU-time prediction.

`ray-atmosphere-cooperative.js` preserves four rays/workgroup and ordered12sample
quadrature, but invokes intersectGravityBody inline for Sun visibility. There is
no existing callback to consume the new queue result. The optional dry-clear
`ray-direct-sky-query-builder.js` has prepare/view-body/Sun-prepare/Sun-body/resolve
with13slots, but does NOT cover these actual atmospheric requests.

`rhi/webgpu-body-query-batch.mjs` already owns generation/view/frame identities,
GPU production, compaction/indirect dispatch and fenced disposal. Reuse its
lifecycle design instead of allocating an unbounded queue per pixel. Existing
scalar root-result ABI cannot distinguish UNKNOWN, clearance and first-hit
distance; do not encode UNKNOWN as miss or publish an arbitrary positive root.

## Required Next Work

Gather only requests admitted by the actual delivered atmosphere branches,
preserving pixel/sample identity, exact origins, clipping and reduction order.
Use bounded tiles/batches, persistent hierarchy resources and explicit UNKNOWN
fallback. Start with Sun visibility only; negative/contact intervals do not
certify nearest roots for camera/path clipping. Full-frame request accounting,
occupancy and fallback-rate evidence must precede allocation/performance claims.

Changed finite-angle/explicit-latitude/elision graph is NOT the delivered
canonical graph. Consumer qualification and epoch ownership of graph/uniforms/
render origin/field/sidecars remain mandatory. Group3 is not extra storage-buffer
capacity: audit standard limits after adding queue/hierarchy bindings.

Acceptance must include gather+queue+fallback+resolve+uploads, HDR/RGBA, actual
full-frame dimensions/settings and paired median/P95. Do not ship sampled
clearance or bypass DEM to get a green FPS metric. Actual browser3FPS remains
unreproduced; earlier small full-RHI frame6.55ms excludes live browser lifecycle.
