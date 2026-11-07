param(
    [Parameter(Mandatory = $true)][string]$Capture,
    [Parameter(Mandatory = $true)][string]$OriginalCapture,
    [Parameter(Mandatory = $true)][string]$RayDump,
    [Parameter(Mandatory = $true)][string]$DawnModule,
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [switch]$BackendLabels,
    [switch]$FirstFused,
    [switch]$Standalone,
    [switch]$BodyProfile,
    [switch]$BodyContinuous,
    [switch]$ReliefTexture,
    [switch]$ReliefFrame,
    [switch]$ReliefRootContext,
    [switch]$ReliefQueryCounters,
    [switch]$ReliefSegmentObserver,
    [switch]$ReliefStepObserver,
    [switch]$DomainSkip,
    [switch]$DomainRecovery,
    [switch]$DomainCache,
    [switch]$DomainMasked,
    [switch]$ReliefCoreGrid,
    [switch]$CoreRectangle,
    [switch]$ReliefWorldDomain,
    [switch]$WorldRadial,
    [switch]$ObserverCoordinates,
    [switch]$ObserverSamples,
    [switch]$ObserverGeography,
    [string]$RootQueries
)
$ErrorActionPreference = 'Stop'
if ($BodyContinuous -and -not $BodyProfile) { throw 'BodyContinuous requires BodyProfile.' }
if ($BodyProfile -and (-not $Standalone -or $BackendLabels -or $FirstFused -or [string]::IsNullOrEmpty($RootQueries) -or
    $ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain)) {
    throw 'BodyProfile requires standalone pinned queries and no other transport.'
}
if ($DomainMasked -and -not ($Standalone -and $ReliefStepObserver -and $DomainSkip -and $DomainRecovery -and $DomainCache)) { throw 'DomainMasked requires full standalone domain cache chain.' }
if ($DomainCache -and -not ($Standalone -and $ReliefStepObserver -and $DomainSkip -and $DomainRecovery)) { throw 'DomainCache requires Standalone ReliefStepObserver DomainSkip DomainRecovery.' }
if ($DomainRecovery -and -not ($Standalone -and $ReliefStepObserver -and $DomainSkip)) { throw 'DomainRecovery requires Standalone ReliefStepObserver DomainSkip.' }
if ($DomainSkip -and -not ($Standalone -and $ReliefStepObserver)) { throw 'DomainSkip requires Standalone ReliefStepObserver.' }
if ($CoreRectangle -and -not ($Standalone -and $ReliefCoreGrid)) { throw 'CoreRectangle requires Standalone ReliefCoreGrid.' }
if ($WorldRadial -and -not ($Standalone -and $ReliefWorldDomain)) { throw 'WorldRadial requires Standalone ReliefWorldDomain.' }
if ($ObserverGeography -and -not $ObserverSamples) { throw 'ObserverGeography requires ObserverSamples.' }
if ($ObserverSamples -and -not $ObserverCoordinates) { throw 'ObserverSamples requires ObserverCoordinates.' }
if ($ObserverCoordinates -and -not ($Standalone -and $ReliefSegmentObserver)) {
    throw 'ObserverCoordinates requires Standalone ReliefSegmentObserver.'
}
if ((($ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain) -and (-not $Standalone -or $BackendLabels -or $FirstFused -or [string]::IsNullOrEmpty($RootQueries))) -or
    (([int][bool]$ReliefTexture + [int][bool]$ReliefFrame + [int][bool]$ReliefRootContext + [int][bool]$ReliefQueryCounters + [int][bool]$ReliefSegmentObserver + [int][bool]$ReliefStepObserver + [int][bool]$ReliefCoreGrid + [int][bool]$ReliefWorldDomain) -gt 1) -or
    (-not ($BodyProfile -or $ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain) -and -not [string]::IsNullOrEmpty($RootQueries))) {
    throw 'Relief transport QA requires Standalone, RootQueries, and exactly one transport mode.'
}
$reliefQa = $BodyProfile -or $ReliefTexture -or $ReliefFrame -or $ReliefRootContext -or $ReliefQueryCounters -or $ReliefSegmentObserver -or $ReliefStepObserver -or $ReliefCoreGrid -or $ReliefWorldDomain
. (Join-Path $PSScriptRoot 'compile-memory.ps1')

# The job owns only this profiler and descendants, including an orphaned target.
if (-not ('AirOwnedProfilerJob' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public sealed class AirOwnedProfilerJob : IDisposable {
    [StructLayout(LayoutKind.Sequential)] struct Basic {
        public long User, JobUser; public uint Flags;
        public UIntPtr Min, Max; public uint Processes; public UIntPtr Affinity;
        public uint Priority, Scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct IO { public ulong A,B,C,D,E,F; }
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public Basic Basic; public IO IO; public UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits info, uint bytes);
    [StructLayout(LayoutKind.Sequential)] struct Security {
        public int Size; public IntPtr Descriptor; public int Inherit;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Startup {
        public int Size; public string Reserved, Desktop, Title;
        public uint X,Y,Width,Height,XChars,YChars,Fill,Flags;
        public ushort Show, ReservedBytes; public IntPtr ReservedData, Input, Output, Error;
    }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedStartup { public Startup Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process, Thread; public uint Id, ThreadId; }
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern IntPtr CreateFile(string path, uint access, uint share, ref Security security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, uint flags, ref UIntPtr size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, UIntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
    static extern bool CreateProcess(string exe, StringBuilder command, IntPtr processSecurity, IntPtr threadSecurity,
        bool inherit, uint flags, IntPtr environment, string directory, ref ExtendedStartup startup, out ProcessInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    IntPtr handle;
    public List<string> CleanupErrors { get; } = new List<string>();
    public AirOwnedProfilerJob() {
        handle = CreateJobObject(IntPtr.Zero, null);
        if (handle == IntPtr.Zero) throw new Win32Exception();
        var info = new Limits(); info.Basic.Flags = 0x2000 | 0x200;
        info.JobMemory = new UIntPtr(6UL * 1024 * 1024 * 1024);
        if (!SetInformationJobObject(handle, 9, ref info, (uint)Marshal.SizeOf<Limits>())) {
            int error = Marshal.GetLastWin32Error(); Dispose(); throw new Win32Exception(error);
        }
    }
    public sealed class Child : IDisposable {
        IntPtr process, thread;
        public uint Id { get; private set; }
        internal Child(IntPtr p, IntPtr t, uint id) { process=p; thread=t; Id=id; }
        public void Resume() {
            if (ResumeThread(thread) != 1) throw new Win32Exception(Marshal.GetLastWin32Error(), "ResumeThread failed or unexpected suspend count");
        }
        public bool WaitForExit(uint milliseconds) {
            uint result=WaitForSingleObject(process, milliseconds);
            if (result == 0) return true;
            if (result == 258) return false;
            throw new Win32Exception();
        }
        public uint ExitCode { get { uint code; if (!GetExitCodeProcess(process, out code)) throw new Win32Exception(); return code; } }
        public void Terminate() {
            if (WaitForExit(0)) return;
            if (!TerminateProcess(process, 1)) {
                int error=Marshal.GetLastWin32Error();
                // Job closure can already be terminating this process (ERROR_ACCESS_DENIED).
                if (!WaitForExit(5000)) throw new Win32Exception(error);
            }
        }
        public void Dispose() {
            Exception failure=null;
            try { Close(ref thread); } catch (Exception e) { failure=e; }
            try { Close(ref process); } catch (Exception e) { failure=failure == null ? e : new AggregateException(failure,e); }
            if (failure != null) throw failure;
        }
    }
    static void Close(ref IntPtr value) {
        if (value == IntPtr.Zero || value == new IntPtr(-1)) return;
        if (!CloseHandle(value)) throw new Win32Exception();
        value=IntPtr.Zero;
    }
    // Windows CRT quoting, including embedded quotes and trailing backslashes.
    public static string Quote(string value) {
        var result=new StringBuilder("\""); int slashes=0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { result.Append('\\', slashes*2+1); result.Append(c); }
            else { result.Append('\\', slashes); result.Append(c); }
            slashes=0;
        }
        result.Append('\\', slashes*2); return result.Append('"').ToString();
    }
    public Child StartSuspended(string exe, string[] arguments, string directory, string stdout, string stderr) {
        if (handle == IntPtr.Zero) throw new ObjectDisposedException("AirOwnedProfilerJob");
        IntPtr input=IntPtr.Zero, output=IntPtr.Zero, error=IntPtr.Zero, list=IntPtr.Zero, handles=IntPtr.Zero, jobs=IntPtr.Zero;
        bool initialized=false;
        try {
            var security=new Security { Size=Marshal.SizeOf<Security>(), Inherit=1 };
            input=CreateFile("NUL", 0x80000000, 3, ref security, 3, 0, IntPtr.Zero);
            output=CreateFile(stdout, 0x40000000, 1, ref security, 1, 0, IntPtr.Zero);
            error=CreateFile(stderr, 0x40000000, 1, ref security, 1, 0, IntPtr.Zero);
            foreach (var file in new[] {input,output,error}) if (file == new IntPtr(-1)) throw new Win32Exception();
            UIntPtr bytes=UIntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref bytes);
            list=Marshal.AllocHGlobal(checked((int)bytes.ToUInt64()));
            if (!InitializeProcThreadAttributeList(list, 2, 0, ref bytes)) throw new Win32Exception();
            initialized=true;
            handles=Marshal.AllocHGlobal(3*IntPtr.Size);
            Marshal.WriteIntPtr(handles, 0, input); Marshal.WriteIntPtr(handles, IntPtr.Size, output); Marshal.WriteIntPtr(handles, 2*IntPtr.Size, error);
            jobs=Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobs, handle);
            // Explicit inherited handles only; atomic Job assignment closes even the suspended orphan gap.
            if (!UpdateProcThreadAttribute(list, 0, new IntPtr(0x20002), handles, new UIntPtr((uint)(3*IntPtr.Size)), IntPtr.Zero, IntPtr.Zero) ||
                !UpdateProcThreadAttribute(list, 0, new IntPtr(0x2000D), jobs, new UIntPtr((uint)IntPtr.Size), IntPtr.Zero, IntPtr.Zero)) throw new Win32Exception();
            var startup=new ExtendedStartup(); startup.Startup.Size=Marshal.SizeOf<ExtendedStartup>();
            startup.Startup.Flags=0x100; startup.Startup.Input=input; startup.Startup.Output=output; startup.Startup.Error=error; startup.Attributes=list;
            var command=new StringBuilder(Quote(exe)); foreach (string arg in arguments) command.Append(' ').Append(Quote(arg));
            ProcessInfo info;
            if (!CreateProcess(exe, command, IntPtr.Zero, IntPtr.Zero, true, 0x08080004, IntPtr.Zero, directory, ref startup, out info)) throw new Win32Exception();
            return new Child(info.Process, info.Thread, info.Id);
        } finally {
            // All resources here are local, never handles belonging to another application.
            if (initialized) DeleteProcThreadAttributeList(list);
            if (list != IntPtr.Zero) Marshal.FreeHGlobal(list);
            if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles);
            if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
            // Kernel closes these in the parent; child has its own inherited copies.
            foreach (var file in new[] {input,output,error}) {
                if (file != IntPtr.Zero && file != new IntPtr(-1) && !CloseHandle(file))
                    CleanupErrors.Add("Parent redirected handle close: " + new Win32Exception().Message);
            }
        }
    }
    public void Dispose() {
        if (handle == IntPtr.Zero) return;
        Exception failure=null;
        // Terminate the entire owned tree even if closing the Job handle fails.
        if (!TerminateJobObject(handle, 1)) failure=new Win32Exception();
        try { Close(ref handle); } catch (Exception e) { failure=failure == null ? e : new AggregateException(failure,e); }
        if (failure != null) throw failure;
    }
}
'@
}
function Test-AirDawnMarkerRuntime {
    param([Parameter(Mandatory = $true)][string]$DawnIndexPath)
    $index = Get-Item -LiteralPath (Resolve-Path -LiteralPath $DawnIndexPath).ProviderPath
    if ($index.PSIsContainer -or $index.Name -ine 'index.js') { throw 'Backend labels require the Dawn package index.js.' }
    $addon = Join-Path $index.DirectoryName 'dist/win32-x64/dawn.node'
    if (-not (Test-Path -LiteralPath $addon -PathType Leaf)) { throw 'Adjacent Dawn win32-x64 addon required for backend labels.' }
    $runtime = Join-Path ([IO.Path]::GetDirectoryName($addon)) 'WinPixEventRuntime.dll'
    if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) { throw 'Adjacent WinPixEventRuntime.dll required for backend labels.' }
    $expected = '81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D'
    $hash = (Get-FileHash -LiteralPath $runtime -Algorithm SHA256).Hash
    if ($hash -ine $expected) { throw 'Backend-label PIX runtime SHA256 mismatch.' }
    $signature = Get-AuthenticodeSignature -LiteralPath $runtime
    if ($signature.Status -ne 'Valid' -or $null -eq $signature.SignerCertificate) {
        throw 'Backend-label PIX runtime requires a Valid Authenticode signature.'
    }
    $signer = $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ($signer -cne 'Microsoft Corporation') { throw 'Backend-label PIX runtime signer must be Microsoft Corporation.' }
    return [pscustomobject]@{ dawnModulePath = $index.FullName; addonPath = $addon;
        path = $runtime; sha256 = $hash.ToUpperInvariant(); signatureStatus = 'Valid'; signer = $signer;
        validated = $true; runtimeLoadingVerified = $false }
}
$repo = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$resolvedDawnModule = (Resolve-Path -LiteralPath $DawnModule).ProviderPath
$markerRuntime = if ($BackendLabels) { Test-AirDawnMarkerRuntime -DawnIndexPath $resolvedDawnModule } else { $null }
$ngfx = if (-not $Standalone) {
    (Resolve-Path -LiteralPath 'C:/Program Files/NVIDIA Corporation/Nsight Graphics 2026.3.1/host/windows-desktop-nomad-x64/ngfx.exe').Path
} else { $null }
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$targetScript = if ($BodyProfile) { 'tools/body-query-profile-dawn.mjs' } elseif ($ReliefWorldDomain) { 'tools/relief-world-domain-dawn.mjs' } elseif ($ReliefCoreGrid) { 'tools/relief-core-grid-dawn.mjs' } elseif ($ReliefStepObserver) { 'tools/relief-step-observer-dawn.mjs' } elseif ($ReliefSegmentObserver) { 'tools/relief-segment-observer-dawn.mjs' } elseif ($reliefQa) { 'tools/relief-texture-dawn-qa.mjs' } else { 'tools/sky-query-color-dawn-qa.mjs' }
$targetArgs = @((Join-Path $repo $targetScript),
    (Resolve-Path -LiteralPath $Capture).Path, (Resolve-Path -LiteralPath $OriginalCapture).Path,
    (Resolve-Path -LiteralPath $RayDump).Path, $resolvedDawnModule)
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Fresh profiler output directory required.' }
$null = New-Item -ItemType Directory -Path $output
$qa = Join-Path $output 'qa'
$trace = Join-Path $output 'trace'
$null = New-Item -ItemType Directory -Path $qa, $trace
$targetArgs += $qa
if ($reliefQa) { $targetArgs += (Resolve-Path -LiteralPath $RootQueries).ProviderPath }
if ($BodyContinuous) { $targetArgs += '--continuous' }
if ($ReliefFrame) { $targetArgs += '--frame-uniform' }
if ($ReliefRootContext) { $targetArgs += '--root-context' }
if ($ReliefQueryCounters) { $targetArgs += '--query-counters' }
if ($ObserverCoordinates) { $targetArgs += '--coordinates' }
if ($ObserverSamples) { $targetArgs += '--samples' }
if ($ObserverGeography) { $targetArgs += '--geography' }
if ($WorldRadial) { $targetArgs += '--radial' }
if ($CoreRectangle) { $targetArgs += '--rectangle' }
if ($DomainSkip) { $targetArgs += $(if ($DomainMasked) { '--domain-masked' } elseif ($DomainCache) { '--domain-cache' } elseif ($DomainRecovery) { '--domain-recovery' } else { '--domain-skip' }) }
if ($BackendLabels) { $targetArgs += '--backend-labels' }
if ($FirstFused) { $targetArgs += '--first-fused' }
$arguments = @('--activity', 'GPU Trace Profiler', '--exe', $node, '--dir', $repo,
    '--args', (($targetArgs | ForEach-Object { '"' + $_ + '"' }) -join ' '),
    '--output-dir', $trace, '--no-timeout', '--start-after-submits', '1', '--limit-to-submits', '12',
    '--max-duration-ms', '100', '--trace-timeout', '60', '--architecture', 'Ampere GA10x',
    '--metric-set-name', 'Top-Level Triage', '--real-time-shader-profiler',
    '--pc-samples-per-pm-interval-per-sm', '4096', '--auto-export', '--set-gpu-clocks', 'unaltered',
    '--collect-screenshot', '0', '--disable-d3d12-debug-layer', '0')
if ($Standalone) { $ngfx = $node; $arguments = $targetArgs }
function Assert-AirProfilerCaps {
    if ($timer.Elapsed.TotalSeconds -gt 120) { throw 'Profiler wall cap.' }
    if ((Get-AirAvailablePhysicalMemory) -lt 4GB) { throw 'Profiler free-memory cap.' }
    $bytes = (Get-ChildItem -LiteralPath $output -File -Recurse | Measure-Object -Property Length -Sum).Sum
    if ($bytes -gt 256MB) { throw 'Profiler output cap.' }
}
$job = $null; $process = $null; $failure = $null; $exitCode = $null
$cleanupErrors = [Collections.Generic.List[string]]::new()
$timer = [Diagnostics.Stopwatch]::StartNew()
try {
    Assert-AirProfilerCaps
    $job = [AirOwnedProfilerJob]::new()
    $process = $job.StartSuspended($ngfx, [string[]]$arguments, $repo, (Join-Path $output 'stdout.log'), (Join-Path $output 'stderr.log'))
    Assert-AirProfilerCaps
    $process.Resume()
    Write-Output "Owned diagnostic pid=$($process.Id); job=6GiB wall=120s output=256MiB"
    while (-not $process.WaitForExit(500)) {
        Assert-AirProfilerCaps
    }
    Assert-AirProfilerCaps
    $exitCode = $process.ExitCode
} catch { $failure = $_.Exception.Message }
finally {
    if ($job) { try { $job.Dispose() } catch { $cleanupErrors.Add("Job close: $($_.Exception.Message)") } }
    if ($job) { foreach ($message in $job.CleanupErrors) { $cleanupErrors.Add($message) } }
    if ($process) {
        try { $process.Terminate() } catch { $cleanupErrors.Add("Owned process terminate: $($_.Exception.Message)") }
        try { if (-not $process.WaitForExit(5000)) { throw 'Owned process did not exit.' } } catch { $cleanupErrors.Add("Owned process wait: $($_.Exception.Message)") }
        try { $process.Dispose() } catch { $cleanupErrors.Add("Owned process close: $($_.Exception.Message)") }
    }
    try { Assert-AirProfilerCaps } catch { $cleanupErrors.Add("Final caps: $($_.Exception.Message)") }
}
$files = @()
try { $files = @(Get-ChildItem -LiteralPath $trace -File -Recurse | ForEach-Object {
    [pscustomobject]@{ name = [IO.Path]::GetRelativePath($trace, $_.FullName); bytes = $_.Length }
}) } catch { $cleanupErrors.Add("Trace inventory: $($_.Exception.Message)") }
$report = [pscustomobject]@{ profilerExit = $exitCode; failure = $failure; seconds = $timer.Elapsed.TotalSeconds;
    observerCoordinates = [bool]$ObserverCoordinates; observerSamples = [bool]$ObserverSamples;
    observerGeography = [bool]$ObserverGeography;
    backendLabels = [bool]$BackendLabels; markerRuntime = $markerRuntime;
    runMode = $(if ($Standalone) { 'standalone-dawn-qa' } else { 'nsight-capture' });
    diagnostic = $(if ($BodyProfile) { 'body-query-profile' } elseif ($ReliefWorldDomain) { 'relief-world-domain' } elseif ($ReliefCoreGrid) { 'relief-core-grid' } elseif ($ReliefStepObserver) { 'relief-step-observer' } elseif ($ReliefSegmentObserver) { 'relief-segment-observer' } elseif ($ReliefQueryCounters) { 'relief-query-counters' } elseif ($ReliefRootContext) { 'relief-root-context' } elseif ($ReliefFrame) { 'relief-frame-uniform' } elseif ($ReliefTexture) { 'relief-texture' } else { 'sky-query' });
    cleanupErrors = @($cleanupErrors); clockPolicy = 'unaltered'; files = $files;
    outputCapPolicy = '256MiB polled every 500ms plus preflight/final; not a filesystem quota';
    sourceAccepted = $false; ordinarySceneAccepted = $false; performanceAccepted = $false }
try { $report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $output 'guard.json') -Encoding utf8 }
catch { $cleanupErrors.Add("Report write: $($_.Exception.Message)"); $report.cleanupErrors = @($cleanupErrors) }
$report | ConvertTo-Json -Depth 5
if ($failure -or $cleanupErrors.Count -or $exitCode -ne 0) { exit 1 }
