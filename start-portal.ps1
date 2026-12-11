param(
    [ValidateSet('api', 'web')][string]$Target = 'api',
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
$portalNodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$portalNode = if ($portalNodeCommand) { $portalNodeCommand.Source } else { $null }
if (-not $portalNode) {
    $portalPackages = Get-AppxPackage '*CodexPrimaryRuntime*' | Sort-Object Version -Descending
    foreach ($portalPackage in $portalPackages) {
        $portalCandidate = Join-Path $portalPackage.InstallLocation 'dependencies\node\bin\node.exe'
        if (Test-Path -LiteralPath $portalCandidate) { $portalNode = $portalCandidate; break }
    }
}
if (-not $portalNode) { throw 'Node.js 22.12+ is required. Install Node.js and reopen PowerShell.' }
if ($Check) { & $portalNode --version; exit $LASTEXITCODE }
Set-Location -LiteralPath (Join-Path $PSScriptRoot $Target)
if ($Target -eq 'api') {
    $Host.UI.RawUI.WindowTitle = 'SW Portal - API'
    if (-not (Test-Path -LiteralPath '.env')) { throw 'api/.env is missing. Copy .env.example and enter Oracle credentials.' }
    $portalConfig = Get-Content -LiteralPath '.env' -Raw
    if ($portalConfig -match '(?m)^DB_PASSWORD\s*=\s*replace_locally\s*$') {
        throw 'Set your real Oracle DB_USER, DB_PASSWORD and DB_CONNECT_STRING in api/.env, save, then rerun: ..\start-portal.ps1 api'
    }
    & $portalNode --env-file=.env src/server.mjs
} else {
    $Host.UI.RawUI.WindowTitle = 'SW Portal - Web'
    & $portalNode node_modules/vite/bin/vite.js --host 127.0.0.1
}
if ($LASTEXITCODE -ne 0) { Write-Host "Server exited with code $LASTEXITCODE. See the error above." -ForegroundColor Red }
