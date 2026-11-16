param(
    [string]$SkillsHome,
    [string[]]$Name = @(),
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
foreach ($requested in $Name) {
    if ($requested -notin $sources.Name) { throw "Unknown project skill: $requested" }
}
if ($Name.Count) { $sources = @($sources | Where-Object { $_.Name -in $Name }) }
$copies = @()

# Check every destination before copying, so a conflict cannot leave a partial update.
foreach ($source in $sources) {
    $sourceFile = Join-Path $source.FullName 'SKILL.md'
    if (-not (Test-Path -LiteralPath $sourceFile -PathType Leaf)) {
        throw "Missing skill entrypoint: $sourceFile"
    }
    foreach ($file in Get-ChildItem -LiteralPath $source.FullName -Recurse -File -Force) {
        $relative = $file.FullName.Substring($source.FullName.Length + 1)
        $destination = Join-Path (Join-Path $SkillsHome $source.Name) $relative
        if (Test-Path -LiteralPath $destination -PathType Container) {
            throw "Skill file destination is a directory: $destination"
        }
        $parent = Split-Path -Parent $destination
        while ($parent) {
            if (Test-Path -LiteralPath $parent -PathType Leaf) { throw "Skill directory destination is a file: $parent" }
            $next = Split-Path -Parent $parent
            if ($next -eq $parent) { break }
            $parent = $next
        }
        if ((Test-Path -LiteralPath $destination) -and -not $Update) {
            if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne
                (Get-FileHash -LiteralPath $destination).Hash) {
                throw "Skill differs: $destination. Inspect it, then use -Update if intended."
            }
        }
        $copies += [pscustomobject]@{ Source = $file.FullName; Destination = $destination }
    }
}

foreach ($copy in $copies) {
    $destinationDir = Split-Path -Parent $copy.Destination
    New-Item -ItemType Directory -Path $destinationDir -Force | Out-Null
    Copy-Item -LiteralPath $copy.Source -Destination $copy.Destination -Force
}
foreach ($source in $sources) {
    Write-Output "Installed $($source.Name) -> $(Join-Path $SkillsHome $source.Name)"
}
