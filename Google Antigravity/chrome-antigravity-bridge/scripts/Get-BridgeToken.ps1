<#
.SYNOPSIS
    Generuje lub wyswietla lokalny token autoryzacyjny dla Antigravity Chrome Bridge.

.DESCRIPTION
    Odczytuje plik konfiguracyjny %USERPROFILE%\.chrome-antigravity-bridge\config.json.
    Jesli plik lub token nie istnieje, automatycznie generuje bezpieczny 48-znakowy token hex.
    Domyslnie kopiuje token do schowka Windows, aby mozna go bylo od razu wkleic w popupie wtyczki Chrome.

.PARAMETER Regenerate
    Wymusza wygenerowanie nowego tokena (nadpisuje poprzedni). Po regeneracji zrestartuj serwer MCP
    i wklej nowy token w popupie wtyczki Chrome.

.PARAMETER Port
    Opcjonalnie ustawia lub zmienia port lokalnego serwera WebSocket (domyslnie 9229).

.PARAMETER NoCopy
    Nie kopiuje tokena do schowka systemowego.

.EXAMPLE
    .\scripts\Get-BridgeToken.ps1
    Wyswietla (lub generuje przy pierwszym uruchomieniu) token i kopiuje go do schowka.

.EXAMPLE
    .\scripts\Get-BridgeToken.ps1 -Regenerate
    Generuje nowy losowy token i kopiuje go do schowka.
#>
[CmdletBinding()]
param(
    [switch]$Regenerate,
    [ValidateRange(1024, 65535)]
    [int]$Port,
    [switch]$NoCopy
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$configDir  = Join-Path $env:USERPROFILE ".chrome-antigravity-bridge"
$configFile = Join-Path $configDir "config.json"

function New-SecureHexToken {
    param([int]$ByteLength = 24)
    $bytes = New-Object byte[] $ByteLength
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    }
    finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace "-", "").ToLowerInvariant()
}

$config = [ordered]@{
    token = ""
    port  = 9229
}

$status = "ISTNIEJACY"

if (Test-Path -LiteralPath $configFile) {
    try {
        $existing = Get-Content -LiteralPath $configFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($existing.token) { $config.token = [string]$existing.token }
        if ($existing.port)  { $config.port  = [int]$existing.port }
    }
    catch {
        Write-Warning "Nie udalo sie odczytac istniejacego pliku config.json. Zostanie utworzony ponownie."
    }
}

$updated = $false

if ($Regenerate -or [string]::IsNullOrWhiteSpace($config.token) -or $config.token.Length -lt 16) {
    $config.token = New-SecureHexToken -ByteLength 24
    $status = if ($Regenerate) { "WYGENEROWANO NOWY (REGENERATE)" } else { "WYGENEROWANO NOWY" }
    $updated = $true
}

if ($PSBoundParameters.ContainsKey("Port") -and $config.port -ne $Port) {
    $config.port = $Port
    $updated = $true
}

if ($updated -or -not (Test-Path -LiteralPath $configFile)) {
    if (-not (Test-Path -LiteralPath $configDir)) {
        New-Item -ItemType Directory -Path $configDir -Force | Out-Null
    }
    ($config | ConvertTo-Json -Depth 5) + "`n" | Set-Content -LiteralPath $configFile -Encoding UTF8 -NoNewline
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Antigravity Chrome Bridge - Token autoryzacyjny" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ("  Status      : {0}" -f $status) -ForegroundColor Green
Write-Host ("  Plik config : {0}" -f $configFile)
Write-Host ("  Port WS     : {0} (ws://127.0.0.1:{0})" -f $config.port)
Write-Host ""
Write-Host "  Auth Token  :" -ForegroundColor Yellow
Write-Host ("  {0}" -f $config.token) -ForegroundColor White
Write-Host ""

if (-not $NoCopy) {
    try {
        Set-Clipboard -Value $config.token
        Write-Host "  [OK] Token zostal skopiowany do schowka (Ctrl+V)." -ForegroundColor Green
    }
    catch {
        Write-Warning "Nie udalo sie skopiowac tokena do schowka: $($_.Exception.Message)"
    }
}

Write-Host ""
Write-Host "  Jak uzyc tokena w Chrome:" -ForegroundColor Cyan
Write-Host "  1. Kliknij ikone AG (Antigravity Chrome Bridge) na pasku Chrome."
Write-Host "  2. Wklej token (Ctrl+V) w pole 'Token autoryzacyjny'."
Write-Host "  3. Kliknij 'Zapisz i polacz' (ikona zmieni status na zielone ON)."
if ($Regenerate) {
    Write-Host ""
    Write-Host "  [UWAGA] Po regeneracji tokena zrestartuj serwer MCP:" -ForegroundColor Yellow
    Write-Host "  .\scripts\Manage-McpServer.ps1 -Action Restart" -ForegroundColor Gray
}
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host ""
