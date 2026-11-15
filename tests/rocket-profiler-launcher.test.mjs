import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const source=readFileSync(new URL('../native/tools/profile-rocket-atmosphere.ps1',import.meta.url),'utf8');
test('Rocket launcher retains owned process tree, finite caps and independent cleanup',()=>{
  for(const text of [". (Join-Path $PSScriptRoot 'owned-profiler-job.ps1')",'$job=[AirOwnedProfilerJob]::new()',
    '$job.StartSuspended(', '$timer.Elapsed.TotalSeconds -gt 570','$timer.Elapsed.TotalSeconds -gt 480',
    '$timer.Elapsed.TotalSeconds-$captureStartedAt -gt 90','(Get-AirAvailablePhysicalMemory) -lt 4GB',
    '$bytes -gt 256MB','$job.Dispose()','$process.Terminate()','$process.WaitForExit(5000)','$process.Dispose()'])
    assert.ok(source.includes(text),text);
  assert.doesNotMatch(source,/Stop-Process|taskkill|Start-Process|Invoke-Expression|Add-Type/);
});
test('direct capture defers submits and releases only its pid/token with unchanged clock/debug policy',()=>{
  const ready=source.indexOf('$ready=Get-Content'),release=source.indexOf("'profile-release.json'");
  assert.ok(ready>0&&release>ready);
  for(const text of ["'--exe',$node","'--start-after-submits','100'","'--limit-to-submits','12'",
    "'--max-duration-ms','100'","'--trace-timeout','60'","'--set-gpu-clocks','unaltered'",
    "'--disable-d3d12-debug-layer','0'",'@{pid=$ready.pid;token=$ready.token}',"performanceAccepted=$false;sourceAccepted=$false"])
    assert.ok(source.includes(text),text);
  assert.match(source,/PIX runtime hash mismatch/);
  assert.match(source,/PIX signature mismatch/);
  assert.ok(source.includes('$ready.queueSubmitCount -ge 100'));
  assert.ok(source.includes('$targetInfo.ParentProcessId -ne $capture.Id'));
  assert.doesNotMatch(source,/--launch-detached|--attach-pid/);
  assert.ok(source.includes("if($SourceSampling){$launchArgs+=@('--real-time-shader-profiler'"));
  assert.ok(source.includes("else{$launchArgs+='--disable-collect-shader-pipelines'}"));
});

test('phase budgets allow export after slow preparation but retain every hard time limit',
  {skip:process.platform!=='win32'},()=>{
    const script=String.raw`
$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($env:AIR_ROCKET_LAUNCHER,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Launcher parse failure'}
$definition=$ast.FindAll({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-Caps'},$true)
if($definition.Count -ne 1){throw 'Unique cap function required'}
. ([scriptblock]::Create($definition[0].Extent.Text))
function Get-AirAvailablePhysicalMemory {return 8GB}
function Get-ChildItem {return [pscustomobject]@{Length=0}}
$output='unused';$timer=[pscustomobject]@{Elapsed=[pscustomobject]@{TotalSeconds=0}}
$result=@()
foreach($case in @(@(479,$null),@(481,$null),@(490,479),@(569,480),@(570.1,480),@(560,469))){
  $timer.Elapsed.TotalSeconds=$case[0];$captureStartedAt=$case[1]
  try{Assert-Caps;$result+='pass'}catch{$result+=$_.Exception.Message}
}
ConvertTo-Json -InputObject $result -Compress
`;
    const run=spawnSync('pwsh',['-NoProfile','-NonInteractive','-Command',script],{
      env:{...process.env,AIR_ROCKET_LAUNCHER:fileURLToPath(new URL('../native/tools/profile-rocket-atmosphere.ps1',import.meta.url))},
      encoding:'utf8',windowsHide:true,timeout:15000,
    });
    assert.equal(run.status,0,run.stderr||run.error?.message);
    assert.deepEqual(JSON.parse(run.stdout),['pass','Profiler preparation wall cap480s','pass','pass',
      'Profiler total wall cap570s','Profiler capture/export wall cap90s']);
  });

test('canonical ground uses a lower sampling rate and checks actual unbudgeted readiness',()=>{
  assert.ok(source.includes("if($CanonicalGround){$profileEnv+='; AIR_ROCKET_PROFILE_CANONICAL_GROUND=1'}"));
  assert.ok(source.includes("if($CanonicalGround){'32768'}else{'4096'}"));
  assert.ok(source.includes("$ready.state -cne 'sun-0-ground' -or $null -ne $ready.atmosphereQueryBudget"));
  assert.ok(source.includes('canonicalGround=[bool]$CanonicalGround'));
});
