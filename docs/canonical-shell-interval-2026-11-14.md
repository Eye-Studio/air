# Canonical stable shell operation intervals

engine/world/canonical-shell-interval.mjs follows the stable quadratic in
shaders/webgpu/ray-intersections.js intersectGravityBodyShellRange. It reuses
shared coordinate primitive and normalized-up models. Ambiguous discriminant,
stable-root sign or small-q branches return unknown, never fabricated coverage.
The supplied finite caller segment is clipped against outward shell roots.
It remains an operation-model candidate, not universal WGSL certification.

Three unit tests compare200 outward/inward rounded stable-root constructions,
caller clipping, degenerate rays and malformed inputs. Root intervals contain
all sampled values. The geographic-domain test additionally reconstructs100
modeled rounded optical origins from retained clear receivers and composes:
shell intervals -> shared virtual-ray volume -> F64 geographic containment.
All100 fit the prepared rectangle without any fixed metre reserve.

The modeled optical origins are NOT a captured GPU bias enclosure. The entire
composed path has not executed as a GPU shader; shell branch/normalization
accuracy assumptions and source support remain separate acceptance gates.
No default renderer change, FPS improvement or deployment is claimed.
Tests: canonical-shell-interval, canonical-virtual-ray-interval,
geographic-box-containment. Historical1m reference test remains as earlier
evidence, not as the new operation model's error margin.
