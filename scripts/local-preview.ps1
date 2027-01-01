param(
  [int]$Port = 3010
)

$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nextEntrypoint = Join-Path $workspace 'node_modules\next\dist\bin\next'

if (-not (Test-Path -LiteralPath $nextEntrypoint)) {
  throw ('Next.js entrypoint not found: ' + $nextEntrypoint)
}

Set-Location -LiteralPath $workspace
Write-Host ('Starting local preview on http://localhost:' + $Port)
Write-Host 'Using the project-local Next.js entrypoint to avoid pnpm junction checks.'
& node $nextEntrypoint dev --webpack --hostname 0.0.0.0 --port $Port
exit $LASTEXITCODE
