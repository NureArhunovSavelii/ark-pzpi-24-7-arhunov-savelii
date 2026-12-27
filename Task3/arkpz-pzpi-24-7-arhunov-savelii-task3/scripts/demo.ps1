param([ValidateSet(2)][int]$Lab=2,[Parameter(Mandatory)][string]$Run,[Parameter(Mandatory)][string]$Action)
Push-Location (Split-Path $PSScriptRoot)
try {
    node scripts/stand.mjs $Run $Action
    if ($LASTEXITCODE) { throw "Lab2 failed ($LASTEXITCODE)" }
} finally { Pop-Location }
