param(
  [Parameter(Mandatory=$true)][string]$SourceRoot,
  [Parameter(Mandatory=$true)][string]$DawnModule,
  [Parameter(Mandatory=$true)][string]$OutputDirectory,
  [Parameter(Mandatory=$true)][string]$Origin,
  [switch]$SourceSampling,
  [switch]$CanonicalGround
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'owned-profiler-job.ps1')
. (Join-Path $PSScriptRoot 'compile-memory.ps1')
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$root=(Resolve-Path -LiteralPath $SourceRoot).ProviderPath
$dawn=(Resolve-Path -LiteralPath $DawnModule).ProviderPath
$runtime=Join-Path (Split-Path $dawn) 'dist/win32-x64/WinPixEventRuntime.dll'
if((Get-FileHash -LiteralPath $runtime).Hash -ine '81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D'){throw 'PIX runtime hash mismatch'}
$signature=Get-AuthenticodeSignature -LiteralPath $runtime
if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -cne 'Microsoft Corporation'){throw 'PIX signature mismatch'}
$output=[IO.Path]::GetFullPath($OutputDirectory)
if(Test-Path -LiteralPath $output){throw 'Fresh output directory required'}
$null=New-Item -ItemType Directory -Path $output
$trace=Join-Path $output 'trace';$null=New-Item -ItemType Directory -Path $trace
$probe=Join-Path $output 'probe'
$ngfx=(Resolve-Path -LiteralPath 'C:/Program Files/NVIDIA Corporation/Nsight Graphics 2026.3.1/host/windows-desktop-nomad-x64/ngfx.exe').ProviderPath
$node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
$targetArgs=@((Join-Path $repo 'tools/rocket-rhi-frame-gpu.mjs'),$dawn,$probe,$root,$Origin,'child')
$profileEnv='AIR_ROCKET_PROFILE_PASSES=1; AIR_ROCKET_PROFILE_CAPTURE=1; AIR_ROCKET_UI_LIGHTING=1; AIR_ROCKET_CAMERA_RESIDENCY=1; AIR_ROCKET_NEAR_GROUND=1'
if($CanonicalGround){$profileEnv+='; AIR_ROCKET_PROFILE_CANONICAL_GROUND=1'}
$launchArgs=@('--activity','GPU Trace Profiler','--exe',$node,'--dir',$repo,'--no-timeout',
  '--args',(($targetArgs | ForEach-Object {[AirOwnedProfilerJob]::Quote($_)}) -join ' '),'--env',$profileEnv,
  '--output-dir',$trace,'--start-after-submits','100','--limit-to-submits','12','--max-duration-ms','100','--trace-timeout','60',
  '--architecture','Ampere GA10x','--metric-set-name','Top-Level Triage',
  '--auto-export','--set-gpu-clocks','unaltered',
  '--collect-screenshot','0','--disable-d3d12-debug-layer','0')
if($SourceSampling){$launchArgs+=@('--real-time-shader-profiler','--pc-samples-per-pm-interval-per-sm',$(if($CanonicalGround){'32768'}else{'4096'}))}
else{$launchArgs+='--disable-collect-shader-pipelines'}
$timer=[Diagnostics.Stopwatch]::StartNew()
$captureStartedAt=$null
function Assert-Caps {
  if($timer.Elapsed.TotalSeconds -gt 570){throw 'Profiler total wall cap570s'}
  if($null -eq $captureStartedAt -and $timer.Elapsed.TotalSeconds -gt 480){throw 'Profiler preparation wall cap480s'}
  if($null -ne $captureStartedAt -and $timer.Elapsed.TotalSeconds-$captureStartedAt -gt 90){throw 'Profiler capture/export wall cap90s'}
  if((Get-AirAvailablePhysicalMemory) -lt 4GB){throw 'Profiler free-memory cap4GiB'}
  $bytes=(Get-ChildItem -LiteralPath $output -File -Recurse | Measure-Object -Property Length -Sum).Sum
  if($bytes -gt 256MB){throw 'Profiler output cap256MiB'}
}
$job=$null;$capture=$null;$failure=$null;$code=$null;$ready=$null;$modules=@()
$cleanup=[Collections.Generic.List[string]]::new()
try {
  Assert-Caps
  $job=[AirOwnedProfilerJob]::new()
  $capture=$job.StartSuspended($ngfx,[string[]]$launchArgs,$repo,(Join-Path $output 'capture.stdout.log'),(Join-Path $output 'capture.stderr.log'))
  $capture.Resume()
  Write-Output "Owned profiler pid=$($capture.Id); prepare480s/capture90s/total570s/job6GiB/free4GiB/output256MiB"
  # WebGPU submit counts do not certify native submits; verify steady GPU markers.
  $readyPath=Join-Path $probe 'profile-ready.json'
  while(-not (Test-Path -LiteralPath $readyPath)){
    Assert-Caps
    if($capture.WaitForExit(0)){throw "Profiler exited before readiness: $($capture.ExitCode)"}
    Start-Sleep -Milliseconds 500
  }
  $ready=Get-Content -Raw -LiteralPath $readyPath | ConvertFrom-Json
  if($CanonicalGround -and ($ready.state -cne 'sun-0-ground' -or $null -ne $ready.atmosphereQueryBudget)){throw 'Canonical ground readiness mismatch'}
  $targetPid=$ready.pid
  $targetInfo=Get-CimInstance Win32_Process -Filter "ProcessId=$targetPid"
  if($targetPid -le 0 -or $targetInfo.ParentProcessId -ne $capture.Id -or -not $targetInfo.CommandLine.Contains($probe)){throw 'Owned target identity mismatch'}
  if(-not $ready.token -or $null -eq $ready.queueSubmitCount -or $ready.queueSubmitCount -ge 100){throw 'Invalid ready token or capture prefix reached too early'}
  $target=Get-Process -Id $targetPid -ErrorAction Stop
  $modules=@($target.Modules | Where-Object {$_.ModuleName -eq 'WinPixEventRuntime.dll'} | ForEach-Object {
    [pscustomobject]@{pid=$targetPid;path=$_.FileName;sha256=(Get-FileHash -LiteralPath $_.FileName).Hash}
  })
  if($modules.Count -ne 1 -or $modules[0].sha256 -ine '81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D'){throw 'Loaded PIX runtime identity mismatch'}
  Assert-Caps
  $captureStartedAt=$timer.Elapsed.TotalSeconds
  @{pid=$ready.pid;token=$ready.token} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $probe 'profile-release.json') -Encoding utf8NoBOM
  while(-not $capture.WaitForExit(500)){Assert-Caps}
  $code=$capture.ExitCode
  Assert-Caps
}catch{$failure=$_.Exception.Message}
finally {
  if($job){try{$job.Dispose()}catch{$cleanup.Add($_.Exception.Message)};foreach($e in $job.CleanupErrors){$cleanup.Add($e)}}
  foreach($process in @($capture)){
    if($process){
      try{$process.Terminate()}catch{$cleanup.Add("Terminate: $($_.Exception.Message)")}
      try{if(-not $process.WaitForExit(5000)){throw 'Owned exit wait failed'}}catch{$cleanup.Add("Wait: $($_.Exception.Message)")}
      try{$process.Dispose()}catch{$cleanup.Add("Close: $($_.Exception.Message)")}
    }
  }
}
$report=[pscustomobject]@{profilerExit=$code;failure=$failure;seconds=$timer.Elapsed.TotalSeconds;cleanupErrors=@($cleanup);
  arguments=$launchArgs;ready=$ready;targetModules=$modules;clockPolicy='unaltered';
  performanceAccepted=$false;sourceAccepted=$false;outputCapPolicy='256MiB polled, not filesystem quota';
  wallCapPolicy='preparation480s/capture-export90s/total570s';captureStartedAtSeconds=$captureStartedAt;
  sourceSampling=[bool]$SourceSampling;shaderPipelineCollection=[bool]$SourceSampling;
  canonicalGround=[bool]$CanonicalGround;samplingIntervalCycles=$(if($SourceSampling){if($CanonicalGround){32768}else{4096}}else{$null})}
$report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $output 'guard.json') -Encoding utf8
$report | ConvertTo-Json -Depth 8
if($failure -or $cleanup.Count -or $code -ne 0){exit 1}
