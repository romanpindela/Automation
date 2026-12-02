<#
.SYNOPSIS
    Zarzadza lokalnym serwerem MCP dla Antigravity Chrome Bridge (Status, Setup, Start, Stop, Restart).

.DESCRIPTION
    Normalnie serwer MCP jest uruchamiany automatycznie przez Google Antigravity (transport stdio)
    na podstawie wpisu w %USERPROFILE%\.gemini\config\mcp_config.json.
    Ten skrypt ulatwia:
      - Setup   : instaluje zaleznosci npm, generuje token i automatycznie rejestruje serwer w mcp_config.json.
      - Status  : sprawdza proces Node, nasluch na porcie WebSocket (127.0.0.1:9229) i konfiguracje Antigravity.
      - Restart : zatrzymuje zawieszony/stary proces serwera MCP (np. po zmianie kodu lub regeneracji tokena).
                  Jesli podasz -Standalone, dodatkowo uruchamia serwer recznie w osobnym oknie do diagnostyki.
      - Stop    : zatrzymuje wszystkie uruchomione instancje procesu chrome-antigravity-bridge MCP.
      - Start   : uruchamia serwer MCP recznie w trybie diagnostycznym (do testow bezposrednich).

.PARAMETER Action
    Akcja do wykonania: Status (domyslnie), Setup, Restart, Stop, Start.

.PARAMETER Standalone
    Przy akcji Restart uruchamia serwer recznie w nowym oknie PowerShell zamiast czekac na Antigravity.

.EXAMPLE
    .\scripts\Manage-McpServer.ps1 -Action Status
    Sprawdza czy serwer MCP dziala i czy port 9229 nasluchuje.

.EXAMPLE
    .\scripts\Manage-McpServer.ps1 -Action Setup
    Instaluje npm, generuje token i rejestruje serwer w mcp_config.json Antigravity.

.EXAMPLE
    .\scripts\Manage-McpServer.ps1 -Action Restart
    Zatrzymuje dzialajace procesy serwera MCP, aby Antigravity uruchomilo swieza instancje.
#>
[CmdletBinding()]
param(
    [ValidateSet("Status", "Setup", "Start", "Stop", "Restart")]
    [string]$Action = "Status",
    [switch]$Standalone
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$projectRoot   = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$mcpServerDir  = Join-Path $projectRoot "mcp-server"
$mcpEntryPoint = Join-Path $mcpServerDir "src\index.js"
$tokenScript   = Join-Path $PSScriptRoot "Get-BridgeToken.ps1"
$bridgeCfgFile = Join-Path $env:USERPROFILE ".chrome-antigravity-bridge\config.json"
$agyMcpConfig  = Join-Path $env:USERPROFILE ".gemini\config\mcp_config.json"

function Get-BridgePort {
    if (Test-Path -LiteralPath $bridgeCfgFile) {
        try {
            $cfg = Get-Content -LiteralPath $bridgeCfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cfg.port) { return [int]$cfg.port }
        } catch {}
    }
    return 9229
}

function Get-McpProcesses {
    $allNode = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
    return @($allNode | Where-Object {
        $_.CommandLine -and $_.CommandLine -like "*chrome-antigravity-bridge*mcp-server*index.js*"
    })
}

function Show-Status {
    $port = Get-BridgePort
    $procs = @(Get-McpProcesses)
    $listener = @(Get-NetTCPConnection -LocalAddress "127.0.0.1" -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    $tokenExists = Test-Path -LiteralPath $bridgeCfgFile
    $mcpConfigured = $false
    $configuredPath = ""

    if (Test-Path -LiteralPath $agyMcpConfig) {
        try {
            $json = Get-Content -LiteralPath $agyMcpConfig -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($json.mcpServers -and $json.mcpServers.PSObject.Properties["chrome-antigravity-bridge"]) {
                $mcpConfigured = $true
                $configuredPath = ($json.mcpServers."chrome-antigravity-bridge".args -join " ")
            }
        } catch {}
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  Antigravity Chrome Bridge - Status serwera MCP" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host ("  Sciezka serwera : {0}" -f $mcpEntryPoint)
    Write-Host ("  Plik tokena     : {0}" -f $(if ($tokenExists) { "OK ($bridgeCfgFile)" } else { "BRAK (uruchom Get-BridgeToken.ps1)" })) -ForegroundColor $(if ($tokenExists) { "Green" } else { "Yellow" })
    Write-Host ("  Wpis w MCP cfg  : {0}" -f $(if ($mcpConfigured) { "OK ($configuredPath)" } else { "BRAK (uruchom -Action Setup)" })) -ForegroundColor $(if ($mcpConfigured) { "Green" } else { "Yellow" })
    Write-Host ("  Procesy node    : {0}" -f $procs.Count) -ForegroundColor $(if ($procs.Count -gt 0) { "Green" } else { "Yellow" })
    foreach ($p in $procs) {
        Write-Host ("    - PID {0}: {1}" -f $p.ProcessId, $p.CommandLine) -ForegroundColor Gray
    }
    Write-Host ("  Port WS 127.0.0.1:{0} : {1}" -f $port, $(if ($listener.Count -gt 0) { "NASLUCHUJE (PID $($listener[0].OwningProcess))" } else { "NIE NASLUCHUJE" })) -ForegroundColor $(if ($listener.Count -gt 0) { "Green" } else { "Yellow" })
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host ""
}

function Stop-McpServer {
    $procs = @(Get-McpProcesses)
    if ($procs.Count -eq 0) {
        Write-Host "[INFO] Brak dzialajacych procesow serwera MCP chrome-antigravity-bridge." -ForegroundColor Yellow
        return
    }
    foreach ($p in $procs) {
        Write-Host ("[STOP] Zatrzymywanie procesu MCP PID {0}..." -f $p.ProcessId) -ForegroundColor Yellow
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 500
    Write-Host "[OK] Procesy serwera MCP zostaly zatrzymane." -ForegroundColor Green
}

function Start-McpServerStandalone {
    if (-not (Test-Path -LiteralPath (Join-Path $mcpServerDir "node_modules"))) {
        throw "Brak katalogu node_modules w $mcpServerDir. Uruchom najpierw: .\scripts\Manage-McpServer.ps1 -Action Setup"
    }
    Write-Host "[START] Uruchamianie serwera MCP w trybie diagnostycznym (nowe okno)..." -ForegroundColor Cyan
    Start-Process -FilePath "node" -ArgumentList "`"$mcpEntryPoint`"" -WorkingDirectory $mcpServerDir
    Start-Sleep -Seconds 1
    Show-Status
}

function Invoke-Setup {
    Write-Host "[SETUP] 1/3 Sprawdzanie Node.js i instalacja zaleznosci npm..." -ForegroundColor Cyan
    $nodeVersion = & node -v
    Write-Host "        Node.js: $nodeVersion" -ForegroundColor Gray

    Push-Location $mcpServerDir
    try {
        & npm install
        & npm test
    }
    finally {
        Pop-Location
    }

    Write-Host "[SETUP] 2/3 Generowanie / odczyt tokena autoryzacyjnego..." -ForegroundColor Cyan
    & $tokenScript

    Write-Host "[SETUP] 3/3 Rejestracja serwera w $agyMcpConfig..." -ForegroundColor Cyan
    $agyDir = Split-Path -Parent $agyMcpConfig
    if (-not (Test-Path -LiteralPath $agyDir)) {
        New-Item -ItemType Directory -Path $agyDir -Force | Out-Null
    }

    $rootObj = [PSCustomObject]@{}
    if (Test-Path -LiteralPath $agyMcpConfig) {
        $raw = Get-Content -LiteralPath $agyMcpConfig -Raw -Encoding UTF8
        if (-not [string]::IsNullOrWhiteSpace($raw)) {
            $parsed = $raw | ConvertFrom-Json
            if ($parsed) { $rootObj = $parsed }
        }
    }

    if (-not ($rootObj.PSObject.Properties["mcpServers"])) {
        $rootObj | Add-Member -NotePropertyName "mcpServers" -NotePropertyValue ([PSCustomObject]@{})
    }

    $serverEntry = [PSCustomObject]@{
        command = "node"
        args    = @($mcpEntryPoint)
    }

    if ($rootObj.mcpServers.PSObject.Properties["chrome-antigravity-bridge"]) {
        $rootObj.mcpServers."chrome-antigravity-bridge" = $serverEntry
    }
    else {
        $rootObj.mcpServers | Add-Member -NotePropertyName "chrome-antigravity-bridge" -NotePropertyValue $serverEntry
    }

    ($rootObj | ConvertTo-Json -Depth 10) + "`n" | Set-Content -LiteralPath $agyMcpConfig -Encoding UTF8 -NoNewline
    Write-Host "[OK] Zarejestrowano chrome-antigravity-bridge w $agyMcpConfig." -ForegroundColor Green
    Write-Host "[INFO] W Antigravity otworz 'Additional Options (...) -> MCP Servers' i kliknij Refresh (lub otworz nowa rozmowe)." -ForegroundColor Cyan
}

switch ($Action) {
    "Status" {
        Show-Status
    }
    "Setup" {
        Invoke-Setup
    }
    "Stop" {
        Stop-McpServer
    }
    "Start" {
        Start-McpServerStandalone
    }
    "Restart" {
        Stop-McpServer
        if ($Standalone) {
            Start-McpServerStandalone
        }
        else {
            Write-Host ""
            Write-Host "[INFO] Serwer MCP zatrzymany. Poniewaz Antigravity zarzadza procesem MCP przez stdio:" -ForegroundColor Cyan
            Write-Host "       1. W Antigravity kliknij: Additional Options (...) -> MCP Servers -> Refresh (lub otworz nowa rozmowe)." -ForegroundColor White
            Write-Host "       2. Wtyczka Chrome polaczy sie ponownie automatycznie w ciagu ~4 sekund (lub kliknij 'Odswiez' w popupie)." -ForegroundColor White
            Write-Host "       (Aby uruchomic serwer recznie do testow, uzyj: .\scripts\Manage-McpServer.ps1 -Action Restart -Standalone)" -ForegroundColor Gray
            Write-Host ""
        }
    }
}
