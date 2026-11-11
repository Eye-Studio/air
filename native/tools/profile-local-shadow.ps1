param(
    [Parameter(Mandatory=$true)][string]$SourceRoot,
    [Parameter(Mandatory=$true)][string]$DawnModule,
    [Parameter(Mandatory=$true)][string]$OutputDirectory,
    [switch]$PipelineLabels
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'owned-profiler-job.ps1')
. (Join-Path $PSScriptRoot 'compile-memory.ps1')
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$root=(Resolve-Path -LiteralPath $SourceRoot).ProviderPath
$dawn=(Resolve-Path -LiteralPath $DawnModule).ProviderPath
$runtime=Join-Path (Split-Path $dawn) 'dist/win32-x64/WinPixEventRuntime.dll'
if ((Get-FileHash -LiteralPath $runtime -Algorithm SHA256).Hash -ine '81ADCFD8253C3489BE720DA7E30F16004DC9A1F02A8B418C6C3AEF4993032E6D') { throw 'PIX runtime hash mismatch' }
$signature=Get-AuthenticodeSignature -LiteralPath $runtime
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -cne 'Microsoft Corporation') { throw 'PIX signature mismatch' }
$output=[IO.Path]::GetFullPath($OutputDirectory)
if(Test-Path -LiteralPath $output){throw 'Fresh output directory required'}
$null=New-Item -ItemType Directory -Path $output
$trace=Join-Path $output 'trace';$null=New-Item -ItemType Directory -Path $trace
$node=(Get-Command node -CommandType Application | Select-Object -First 1).Source
$ngfx=(Resolve-Path -LiteralPath 'C:/Program Files/NVIDIA Corporation/Nsight Graphics 2026.3.1/host/windows-desktop-nomad-x64/ngfx.exe').ProviderPath
$targetArgs=@((Join-Path $repo 'tools/local-shadow-method-rhi-gpu.mjs'),$dawn,(Join-Path $output 'probe'),$root,'child')
$profileEnv='AIR_LOCAL_SHADOW_PROFILE=1'
if($PipelineLabels){$profileEnv+='; AIR_LOCAL_SHADOW_PIPELINE_LABELS=1'}
$arguments=@('--activity','GPU Trace Profiler','--exe',$node,'--dir',$repo,
  '--args',(($targetArgs | ForEach-Object { [AirOwnedProfilerJob]::Quote($_) }) -join ' '),
  '--env',$profileEnv,'--output-dir',$trace,'--no-timeout',
  '--start-after-ms','15000','--limit-to-submits','12','--max-duration-ms','100','--trace-timeout','60',
  '--architecture','Ampere GA10x','--metric-set-name','Top-Level Triage',
  '--real-time-shader-profiler','--pc-samples-per-pm-interval-per-sm','4096',
  '--auto-export','--set-gpu-clocks','unaltered','--collect-screenshot','0','--disable-d3d12-debug-layer','0')
$timer=[Diagnostics.Stopwatch]::StartNew()
function Assert-Caps {
  if($timer.Elapsed.TotalSeconds -gt 120){throw 'Profiler wall cap'}
  if((Get-AirAvailablePhysicalMemory) -lt 4GB){throw 'Profiler free-memory cap'}
  $bytes=(Get-ChildItem -LiteralPath $output -File -Recurse | Measure-Object -Property Length -Sum).Sum
  if($bytes -gt 256MB){throw 'Profiler output cap'}
}
$job=$null;$process=$null;$failure=$null;$code=$null;$targetModules=@();$cleanup=[Collections.Generic.List[string]]::new()
try {
  Assert-Caps
  $job=[AirOwnedProfilerJob]::new()
  $process=$job.StartSuspended($ngfx,[string[]]$arguments,$repo,(Join-Path $output 'stdout.log'),(Join-Path $output 'stderr.log'))
  Assert-Caps
  $process.Resume()
  Write-Output "Owned profiler pid=$($process.Id); clocks unaltered; wall120s/memory6GiB/output256MiB"
  while(-not $process.WaitForExit(500)){
    Assert-Caps
    $ready=Join-Path $output 'probe/profile-ready.json'
    if(-not $targetModules.Count -and (Test-Path -LiteralPath $ready)){
      $targetPid=(Get-Content -Raw -LiteralPath $ready | ConvertFrom-Json).pid
      $target=Get-Process -Id $targetPid -ErrorAction SilentlyContinue
      if($target){$targetModules=@($target.Modules | Where-Object {$_.ModuleName -eq 'WinPixEventRuntime.dll'} | ForEach-Object {
        [pscustomobject]@{pid=$targetPid;path=$_.FileName;sha256=(Get-FileHash -LiteralPath $_.FileName -Algorithm SHA256).Hash}
      })}
    }
  }
  $code=$process.ExitCode
  Assert-Caps
}catch{$failure=$_.Exception.Message}
finally{
  if($job){try{$job.Dispose()}catch{$cleanup.Add($_.Exception.Message)};foreach($e in $job.CleanupErrors){$cleanup.Add($e)}}
  if($process){
    try{$process.Terminate()}catch{$cleanup.Add("Terminate: $($_.Exception.Message)")}
    try{if(-not $process.WaitForExit(5000)){throw 'Profiler exit wait failed'}}catch{$cleanup.Add("Wait: $($_.Exception.Message)")}
    try{$process.Dispose()}catch{$cleanup.Add("Close: $($_.Exception.Message)")}
  }
  try{Assert-Caps}catch{$cleanup.Add($_.Exception.Message)}
}
$report=[pscustomobject]@{profilerExit=$code;failure=$failure;seconds=$timer.Elapsed.TotalSeconds;cleanupErrors=@($cleanup);
  clockPolicy='unaltered';arguments=$arguments;markerRuntime=$runtime;targetModules=$targetModules;
  outputCapPolicy='256MiB polled every500ms, not filesystem quota';performanceAccepted=$false;sourceAccepted=$false}
$report | Add-Member -NotePropertyName pipelineLabels -NotePropertyValue ([bool]$PipelineLabels)
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $output 'guard.json') -Encoding utf8
$report | ConvertTo-Json -Depth 6
if($failure -or $cleanup.Count -or $code -ne 0){exit 1}
