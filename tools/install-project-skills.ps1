param(
    [string]$SkillsHome,
    [switch]$Update
)

$ErrorActionPreference = 'Stop'
if (-not $SkillsHome) {
    $codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
    $SkillsHome = Join-Path $codexHome 'skills'
}
$sourceRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'skills'
$sources = @(Get-ChildItem -LiteralPath $sourceRoot -Directory -Filter 'air-*')
if ($sources.Count -eq 0) { throw "No Air skills found in $sourceRoot" }

# Check every destination before copying, so a conflict cannot leave a partial update.
foreach ($source in $sources) {
    $sourceFile = Join-Path $source.FullName 'SKILL.md'
    if (-not (Test-Path -LiteralPath $sourceFile -PathType Leaf)) {
        throw "Missing skill entrypoint: $sourceFile"
    }
    $destination = Join-Path (Join-Path $SkillsHome $source.Name) 'SKILL.md'
    if ((Test-Path -LiteralPath $destination) -and -not $Update) {
        if ((Get-FileHash -LiteralPath $sourceFile).Hash -ne
            (Get-FileHash -LiteralPath $destination).Hash) {
            throw "Skill differs: $destination. Inspect it, then use -Update if intended."
        }
    }
}

foreach ($source in $sources) {
    $destinationDir = Join-Path $SkillsHome $source.Name
    New-Item -ItemType Directory -Path $destinationDir -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $source.FullName 'SKILL.md') -Destination $destinationDir -Force
    Write-Output "Installed $($source.Name) -> $destinationDir"
}
