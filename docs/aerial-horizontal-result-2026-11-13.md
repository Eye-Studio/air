# Horizontal Pair Cost And Quality Result

Candidate1592bcb17, protocol858f7e32f fixed before execution. Owner17732
terminal0/504236.5959ms, no deadline/errors/diagnostics.13source/owner tests PASS
and16runtime RGB Naga modules PASS. Six full-RHI ABBAAB cohorts at512x320,
1024x640display controls, followed by fresh same-frame HDR comparisons.
Exact three-source delta/frame/assets verification PASS. All12display and
12HDRpairs PASS. Overall costAccepted=false,mixedBenefit=false,accepted=false.

Pooled whole-GPU medians canonical -> horizontal candidate, milliseconds:
- view-ground6.291456 ->4.784128.
- view-horizon11.14112 ->10.81344 (less than required5%gain).
- sun-10-ground25.821184 ->15.466496.
- sun-10-horizon20.97152 ->18.612224.
- sun-0-ground335.806464 ->164.036608.
- sun-0-horizon203.882496 ->158.728192.
- sun--5-ground24.379392 ->13.369344.
- sun--5-horizon25.034752 ->22.478848.

All states meet same-role drift, but original pooled/paired tail/fence gates
still reject several views. Do not infer shader causality for inactive sky
variation. Do not compare earlier quarter medians as a direct paired comparison;
the extra producer work is an expected risk, not isolated causality proof.
No threshold waiver, unchanged retry, default/native/production promotion.
Better potential geometric support alone did not establish adequate cost.

Archive docs/evidence/aerial-horizontal-cost-hdr-20261113/capture.zip,
18832283bytes, SHA256 bd5ba6d88a37a70f617592f926293f0fcf74d5a7ed8ddce7326e09c00a93adc5.
Extract and run tools/verify-aerial-rgb-cost.mjs <root> --horizontal-pairs;
expected exit1/evidenceValid/displayAccepted/newHdr.hdrAccepted=true.
No GPU process remains live. Ordinary browser FPS/cold-start/Metal unqualified.

## Closed Alternatives And Next Boundary

Independent audit found the older whole-binding texture transport rejection:
docs/relief-texture-2026-11-06.md, root2.818->3.670ms/sky1.049->1.442ms with worse
compile, despite exact controls. Do NOT rediscover it via width/format/helper
sweeps. Coarse-only texture access needs a new concrete justification; presumed
cache benefit is not one. It is not the earlier ninth-SSBO vector-alias variant.

Stop shape/coverage tuning. Next distinct architecture is a camera-frustum
volume of cumulative spectral scatter/transmission, sampled by surface depth,
with explicit quality/domain/fallback policy. This addresses depth variation
without repeating whole integrations for every surface pixel. It is NOT yet
implemented and no speed/fidelity claim follows from the reference design.
Retain scene/DEM Sun visibility, RGB transmission, source energy, original
comparison gates, portable resource limits and shared shader/host contracts.
Do not replace occlusion by a sky color, scalar opacity or fake ambient light.

Primary references inspected2026-11-13:
- https://dev.epicgames.com/documentation/en-us/unreal-engine/sky-atmosphere-component-in-unreal-engine describes separate transmittance, sky and aerial-perspective LUTs.
- https://github.com/sebh/UnrealEngineSkyAtmosphere/blob/master/Resources/RenderSkyRayMarching.hlsl contains camera-volume generation/depth mapping and near-ground handling; its shown fast path rejects colored-transmittance mode, so it is NOT a drop-in replacement for our RGB contract.
- https://github.com/sebh/UnrealEngineSkyAtmosphere/blob/master/Application/Game.cpp allocates camera volumes separately from other lookup tables.

The large Hillaire PDF failed web retrieval and the alternate publisher PDF
returned403; no full-paper reading or formula/code port is claimed. The source
and official docs above support architecture investigation only. Low-resolution
volumes trade precision for cost and must earn actual game-scene acceptance.
