# Mandatory startup priority

Only RHI scheduling changes: eager optional reflections start after mandatory
Post/Blit, character and refit awaits. Shader contents, settings, runtime frame
demand, failure ownership and disposal behavior are unchanged.

An isolated c458166de+this patch ran on RTX3060Ti/D3D12 with real Rocket
actor/camera data and the complete near-ground solar attribution protocol.
All12display images are byte-exact to authenticated original-source captures.
No GPU errors.64API intervals resolved; Post/Blit completed at162660.0755ms
before optional reflection work began at163260.6249ms, with no overlap.

This establishes ordering, not fast startup or a cold-cache improvement.
Direct/specular pipeline API waits still exceed100s and remain OPEN. Whole
process348.566s includes complete preparation/rendered checks, not first frame.
Native/mobile, live browserFPS and other original goals are not qualified here.

Detailed raw evidence is retained on the research branch in the startup
priority protocol; this release includes no experimental terrain/optics code.
Source-order/lifecycle tests accompany the patch. Production delivery still
requires the normal build and trusted public revision verification.
