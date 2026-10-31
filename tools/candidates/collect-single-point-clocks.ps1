param([Parameter(Mandatory=$true)][string]$OutputFile)
$ErrorActionPreference='Stop'
if(Test-Path -LiteralPath $OutputFile) { throw 'Refusing to append a second observation to an existing receipt' }
for($i=0;$i -lt 30;$i++) {
  $line=& 'C:/Windows/System32/nvidia-smi.exe' --query-gpu=timestamp,pstate,clocks.gr,clocks.mem,power.draw,utilization.gpu --format=csv,noheader
  if($LASTEXITCODE -ne 0) { throw 'GPU clock query failed' }
  $line | Out-File -LiteralPath $OutputFile -Append -Encoding utf8
  Start-Sleep -Seconds 1
}
