# Point-Grid Height And Weight Enclosures

## Frozen Protocol

Connect point-coordinate segment bounds to the immutable height pyramid using
the actual pointHeightSample bilinear function and smoothstep weights. Fully
outside point support returns height/weight zero; any support-boundary crossing
stays unknown until split. Unknown coordinates never become empty space.

Inside support, the texel rectangle includes all bilinear neighbors. Two rounded
mix stages enclose row/final interpolation. Smoothstep is bounded through its
rounded division, clamp and polynomial; final weight products are NOT clipped
back to[0,1]. Bounds outside that interval cannot yet enter the scalar-composition
contract, even if their height/weight enclosure passes.

`AIR_POINT_SAMPLE_VALUES=1` explicitly selects the existing owned GPU probe's
new value mode. It copies both actual pointHeightCoordinate and pointHeightSample
functions. Actual actor/camera grids,273retained rays, near/far/transition spans
and five times per span provide sample checks. Extra toy transition and support
crossing cases must exercise active weights and fail-closed unknown behavior.

Shader case stride stays176B; output is coordinateXY,height,weight. The full
captured field is padded to the audited20635844B capacity, labeled inferred
rather than observed GPU readback. Save raw inputs/outputs, all bounds, dependency
sources, shader and diagnostics. No original coordinate run is repeated.

This is a sampled point-grid arithmetic/domain candidate, not continuous-segment
proof, parent ERP, actor moat-mask, altitude or whole-ray visibility acceptance.
No production graph/default changes; no claim of game FPS improvement.

## Result

RTX3060Ti / Dawn D3D12 owner17852 terminated with code0 after720.3515ms.
3280contexts x5times produced16400coordinate/height/weight records. All15020
bounded samples were enclosed;1380unknown samples are not counted as passes.
Four owned buffers were destroyed; no GPU errors were recorded.

The bounded samples include8190exact-one plateau weights,5460outside-support
height/weight zeros and1370transition weights. Of these,1365have conservative
weight intervals extending outside[0,1]; compositionAdmissible=false MUST prevent
feeding them into the current scalar composition model. No output clipping was
used to turn them into certificates. The named active transition has weights
near0.251619; its height interval is[338.6559143066406,339.6182556152344] and
weight interval[0.2336754947900772,0.2706785798072815].

273real contexts cross support and remain unknown;546actual outside samples
within those contexts return exact height/weight zero. The extra named boundary
control starts at x=0 and moves inside; it does not itself witness an outside
sample. Two coordinate-domain controls remain unknown as well.

Archive: docs/evidence/point-grid-values-20261111,719432compressed bytes,
SHA256 b3caaebc920f8c165d35c4914ba5ecc841f6f69ee99fcb70786ca3ae9af70347.
The archive has no embedded parents: the field, source shader and ray records
are supplied from the separately pinned complete actual-ray archive(a1f9e060).
The verifier now rejects changed frame/ray/offset/six-span schedules and the
entire probe shader including its entrypoint, bindings and call path. Initial
self-consistency-only verification admitted a recomputed altered fixture; the
independent reviewer exposed this gap before integration. Regression tests cover
self-consistent frame alteration and changed entrypoint as well as raw damage.
All five model dependencies were saved in-run. Both sampled WGSL functions are
byte-identical to the retained real shader. The saved driver predates explicit
named-control assertions added after this run: offline verification checks those
controls against actual raw output; do not relabel that as an in-run assertion.

Reproduce archive checks without another GPU job:
`node --test tests/point-grid-value-envelope.test.mjs tests/point-grid-value-evidence.test.mjs`.
These include mutated output/interval/input/field rejection. The bounded CPU
operation model and sampled GPU agreement do not prove continuous coverage,
all compiler transformations or whole-ray correctness. Parent ERP, actor mask,
radial altitude and completed first-root/miss controls still precede acceleration.
