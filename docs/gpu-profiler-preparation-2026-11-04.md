# Hardware Profiler Preparation

No Nsight profile collected, no profiler installed or executed yet. This is a
verified local prerequisite, not a performance fix or a current blocker for the
entire world/water/platform/game goal. User license approval requested once via
the existing async question; do not ask again unless scope/terms change.

Inventory2026-11-04: no ngfx,nsys,ncu,renderdoccmd,pix in PATH; no matching installs
in Program Files/NVIDIA Corporation or Program Files roots. Windows Kits10 has
SDK components but no observed WPT folder. NVIDIA FrameViewSDK exists. This is
not proof no portable tool exists anywhere on disk, and no exhaustive disk scan
was performed. Do not claim hardware counters/stalls/occupancy have been read.

Official vendor source: [Nsight Graphics download](https://developer.nvidia.com/nsight-graphics/get-started).
Direct non-tokenized download endpoint:

```text
https://developer.nvidia.com/downloads/assets/tools/secure/nsight-graphics/2026_4_0/windows_x64/nvidia_nsight_graphics_2026.4.0.26300-windows_x64.msi
```

Local ignored artifact in mobile-install-preflight:
`.air-agents/tooling/NVIDIA_Nsight_Graphics_2026.4.0.26300-windows_x64.msi`.
694321152 bytes; SHA-256
`8d71c99baeec88c854ebe1e9b01d9f7b2991851315df980edd09e707f959452c`
matches NVIDIA download response metadata. Authenticode status **Valid**, signer
NVIDIA Corporation, DigiCert2026 timestamp. Read-only MSI metadata: product
NVIDIA Nsight Graphics2026.4.0, ProductVersion26.4.26300.2032, ALLUSERS=1.
MSI has LicenseAgreementDlg/LicenseAcceptedCheckBox. No installation requested;
MSI metadata was read only.
Do not add installer or expiring signed URL tokens to Git.

The [license](https://docs.nvidia.com/nsight-graphics/CopyrightAndLicenses/index.html)
requires agreement before use and includes restrictions on publishing certain
cross-vendor performance comparisons. Explicit approval is pending; do not
silently accept the checkbox or bypass it by quiet/admin extraction or first use.

After approval, recheck artifact signature/hash and use the normal trusted
installer. Do not alter driver, TDR, counter permissions, browser sandbox or
certificate checking. An unexpected elevation/security/terms decision remains
a distinct gate. Do not install an Alpha MCP server or give it broad capture
access as an implicit side effect of installing a profiler.

Vendor [GPU Trace documentation](https://docs.nvidia.com/nsight-graphics/UserGuide/gpu-trace-overview.html)
describes ngfx CLI capture and submit-based triggering. First inspect the actual
installed CLI help/version. Native headless submit capture and Chrome's actual
backend have different targeting constraints: a root-only replay is not the
expensive full Specular production pass, and native Vulkan is not browser D3D12.
Prefer a bounded capture of the actual production workload, retain exact source/
input identity, and verify output/trace completeness. No arbitrary browser
relaunch, broad process capture or settings weakening to make injection work.
