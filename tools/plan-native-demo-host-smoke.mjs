import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyNativeDemoPackage } from './verify-native-demo-package.mjs';
import { inspectWindowsImports } from './windows-pe-dependencies.mjs';
import { classifyWindowsImports } from './windows-runtime-policy.mjs';

const PLAN_KIND = 'ground-windows-demo-clean-host-smoke-plan';
const EXE = 'GROUND.exe';

/** Strip secrets-prone fields; keep only safe basenames and allowlisted strings. */
function safeBasename(value) {
  if (typeof value !== 'string' || !value) return null;
  const base = path.basename(value.replaceAll('\\', '/'));
  if (!base || base === '.' || base === '..' || /[\0\r\n]/.test(base)) return null;
  return base;
}

function plannedCheck(id, category, evidenceRequired) {
  return {
    id,
    category,
    status: 'planned',
    executed: false,
    evidenceRequired,
  };
}

/**
 * Derive VC runtime needs from PE bytes when possible; otherwise from the
 * verified manifest dependencyAudit. Never loads or launches the executable.
 */
export function resolveVcImportPlan(executableBytes, dependencyAudit) {
  if (executableBytes instanceof Uint8Array || Buffer.isBuffer(executableBytes)) {
    try {
      const inspection = inspectWindowsImports(executableBytes);
      const classified = classifyWindowsImports(inspection);
      return {
        importSource: 'pe-bytes',
        machine: classified.machine,
        neededVcImports: [...classified.vcRuntimeNames],
        systemContractNames: [...classified.systemContractNames],
        unclassifiedNames: [...classified.unclassifiedNames],
        staticVcImportsAbsent: classified.staticVcImportsAbsent,
        dynamicLoadsInspected: false,
        normalImports: [...inspection.imports],
        delayImports: [...inspection.delayImports],
      };
    } catch {
      // Fall through to manifest audit for non-PE fixtures.
    }
  }
  if (dependencyAudit && typeof dependencyAudit === 'object' && !Array.isArray(dependencyAudit)) {
    const needed = Array.isArray(dependencyAudit.vcRuntimeNames)
      ? dependencyAudit.vcRuntimeNames.filter(name => typeof name === 'string')
      : [];
    return {
      importSource: 'manifest-dependencyAudit',
      machine: dependencyAudit.machine === 'x64' ? 'x64' : null,
      neededVcImports: [...needed].sort(),
      systemContractNames: Array.isArray(dependencyAudit.systemContractNames)
        ? [...dependencyAudit.systemContractNames] : [],
      unclassifiedNames: Array.isArray(dependencyAudit.unclassifiedNames)
        ? [...dependencyAudit.unclassifiedNames] : [],
      staticVcImportsAbsent: dependencyAudit.staticVcImportsAbsent === true,
      dynamicLoadsInspected: false,
      normalImports: Array.isArray(dependencyAudit.normalImports)
        ? [...dependencyAudit.normalImports] : [],
      delayImports: Array.isArray(dependencyAudit.delayImports)
        ? [...dependencyAudit.delayImports] : [],
    };
  }
  return {
    importSource: 'unavailable',
    machine: null,
    neededVcImports: [],
    systemContractNames: [],
    unclassifiedNames: [],
    staticVcImportsAbsent: null,
    dynamicLoadsInspected: false,
    normalImports: [],
    delayImports: [],
  };
}

function backendEvidenceLanes() {
  return {
    vulkan: {
      status: 'unexecuted',
      separateFromDx12: true,
      evidenceRequired: [
        'Clean-host launch with WGPU_BACKEND=vulkan (or equivalent) without developer SDK caches',
        'First menu frame and sustained demo frame without validation panic',
        'Record OS/GPU/driver; do not reuse DX12 timings',
      ],
      note: 'Vulkan acceptance is independent of DX12/DXC/FXC evidence',
    },
    dx12: {
      status: 'unexecuted',
      separateFromVulkan: true,
      dxc: {
        status: 'unexecuted',
        pairRequired: ['dxcompiler.dll', 'dxil.dll'],
        evidenceRequired: [
          'Ordinary DXC pair present beside EXE or discoverable without developer checkout caches',
          'HAL reports DXC compilation; both DLLs loaded; menu/demo frame recorded',
        ],
        note: 'DXC pair discovery is not compiler load or frame acceptance',
      },
      fxc: {
        status: 'unexecuted',
        evidenceRequired: [
          'If DXC pair absent, record FXC fallback warning and separate FXC frame evidence',
          'Do not treat FXC fallback as DXC or Vulkan acceptance',
        ],
        note: 'FXC is compatibility fallback only; separate from DXC and Vulkan gates',
      },
    },
  };
}

function hostConstraintPlan() {
  return {
    noDeveloperCache: {
      required: true,
      status: 'planned',
      detail: 'Host must lack Air checkout, Cargo/npm caches, Rust/Node toolchains and SDK side-loads used only by developers',
    },
    unsignedOrQuarantined: {
      required: true,
      status: 'planned',
      detail: 'Exercise Mark-of-the-Web / Zone.Identifier and unsigned EXE SmartScreen prompts without disabling security settings',
    },
    nonAdmin: {
      required: true,
      status: 'planned',
      detail: 'Launch and play as a standard (non-administrator) Windows user',
    },
    arbitraryCwd: {
      required: true,
      status: 'planned',
      detail: 'Start GROUND.exe with working directories other than the package root, including paths with spaces/non-ASCII',
    },
  };
}

function plannedChecks(vc) {
  const checks = [
    plannedCheck('package-integrity', 'inventory',
      'verifyNativeDemoPackage inventory/size/SHA-256 already satisfied before this plan'),
    plannedCheck('binary-hash', 'identity',
      `Record GROUND.exe SHA-256 and refuse mutation; plan binds the verified digest`),
    plannedCheck('vc-runtime-closure', 'dependencies',
      vc.neededVcImports.length
        ? `Supply or prove OS presence of: ${vc.neededVcImports.join(', ')} without shipping unreviewed DLLs from this planner`
        : 'Confirm static VC imports absent or document required VC Redistributable on clean host'),
    plannedCheck('no-developer-cache', 'host',
      'Clean Windows image without Air checkout, Rust/Node, Cargo/npm caches or developer DXC overrides'),
    plannedCheck('unsigned-quarantine', 'host',
      'Unsigned/quarantined download path: MotW retained; do not clear Zone.Identifier or soften Defender for the test'),
    plannedCheck('non-admin', 'host',
      'Standard-user launch; no elevation prompt acceptance as success'),
    plannedCheck('arbitrary-cwd', 'host',
      'Launch from arbitrary cwd and from paths with spaces/non-ASCII; assets resolve via package mount'),
    plannedCheck('lifecycle-startup-menu', 'lifecycle',
      'Cold start to menu, input focus, audio device open, graceful exit without hang'),
    plannedCheck('lifecycle-demo-relaunch', 'lifecycle',
      'Enter demo gameplay, save/relaunch if applicable, exit to OS; missing-network remains usable'),
    plannedCheck('frame-vulkan', 'frames',
      'Separate Vulkan first-frame and sustained frame-time percentiles on declared minimum GPU'),
    plannedCheck('frame-dx12-dxc', 'frames',
      'Separate DX12+DXC first-frame and sustained percentiles; do not cite Vulkan numbers'),
    plannedCheck('frame-dx12-fxc', 'frames',
      'If FXC path is exercised, record separate FXC frame evidence; never merge with DXC or Vulkan'),
  ];
  return checks;
}

/**
 * Offline clean-Windows host acceptance PLAN for an exact verified native demo
 * package. Read-only: never launches GROUND.exe, never installs, never supplies
 * DLLs, never invokes SteamCMD/CI/upload, and never modifies the host or package.
 */
export async function planNativeDemoHostSmoke(packageDirectory) {
  if (typeof packageDirectory !== 'string' || !packageDirectory) {
    throw Error('Package directory required');
  }
  const verified = await verifyNativeDemoPackage(packageDirectory);
  const exeEntry = verified.entries.find(entry => entry.path === EXE && entry.kind === 'executable');
  if (!exeEntry) throw Error('Verified package lacks GROUND.exe executable entry');

  const exePath = path.join(verified.directory, EXE);
  const executableBytes = await readFile(exePath);
  if (executableBytes.length !== exeEntry.bytes) {
    throw Error('Executable size drifted after verification');
  }
  const vc = resolveVcImportPlan(executableBytes, verified.dependencyAudit);

  const openGates = [
    ...verified.openGates,
    'Clean-Windows host smoke remains planned-only; this CLI does not execute the binary',
    'Vulkan and DX12/DXC/FXC frame evidence must be recorded separately on a real clean host',
    'Unsigned/quarantined and non-admin/arbitrary-cwd behavior unproven by this planner',
  ];
  if (vc.importSource === 'unavailable') {
    openGates.push('PE/manifest VC import audit unavailable; clean-host dependency closure blocked');
  }
  if (vc.neededVcImports.length) {
    openGates.push('VC runtime DLLs required on clean host; planner does not supply them');
  }
  if (vc.dynamicLoadsInspected !== true) {
    openGates.push('Dynamic DXC/FXC loads not inspected by PE import tables');
  }

  return {
    schemaVersion: 1,
    kind: PLAN_KIND,
    publicationReady: false,
    packageDirectory: verified.directory,
    packageKind: verified.kind,
    stagingRevision: verified.stagingRevision,
    sourceIdentity: verified.sourceIdentity,
    sourceDirty: verified.sourceDirty,
    cargoReportSha256: verified.cargoReportSha256,
    artifact: verified.artifact,
    verifiedFiles: verified.files,
    verifiedBytes: verified.bytes,
    executable: {
      path: EXE,
      basename: safeBasename(EXE),
      bytes: exeEntry.bytes,
      sha256: exeEntry.sha256,
    },
    vcRuntime: {
      importSource: vc.importSource,
      machine: vc.machine,
      neededVcImports: vc.neededVcImports,
      staticVcImportsAbsent: vc.staticVcImportsAbsent,
      dynamicLoadsInspected: false,
      systemContractNames: vc.systemContractNames,
      unclassifiedNames: vc.unclassifiedNames,
    },
    backendEvidence: backendEvidenceLanes(),
    hostConstraints: hostConstraintPlan(),
    checks: plannedChecks(vc),
    prohibitedActions: [
      'launch-GROUND.exe',
      'SteamCMD',
      'install',
      'supply-runtime-DLLs',
      'clear-Zone.Identifier',
      'disable-Defender-or-SmartScreen',
      'CI-upload',
      'store-publication',
      'modify-host-or-package',
    ],
    openGates,
    cleanMachineAccepted: false,
    scope: 'Offline clean-Windows host smoke PLAN only after verifyNativeDemoPackage; identifies binary hash and VC imports; separates Vulkan vs DX12/DXC/FXC evidence; never launches, installs, supplies DLLs, clears quarantine, or claims clean-machine results',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) {
    console.error('Usage: node tools/plan-native-demo-host-smoke.mjs <package-directory>');
    process.exitCode = 1;
  } else {
    planNativeDemoHostSmoke(process.argv[2])
      .then(result => console.log(JSON.stringify(result, null, 2)))
      .catch(error => { console.error(error.message); process.exitCode = 1; });
  }
}
