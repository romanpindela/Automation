<#
.SYNOPSIS
    Przygotowuje katalog _MIGRATION_BACKUP z kontekstem sesji Antigravity oraz pakuje
    cały projekt do archiwum .zip (z pominięciem katalogów cache/tymczasowych).

.DESCRIPTION
    Skrypt kompatybilny z Windows PowerShell 5.1 (nie wymaga zewnętrznych modułów).
    Działa w dwóch trybach (-Action):
      - Prepare : Tworzy _MIGRATION_BACKUP, kopiuje brain, conversations oraz lokalne reguły/skille,
                  a także zwraca drzewo katalogów projektu w JSON.
      - Pack    : Pakuje cały katalog projektu (wraz z _MIGRATION_BACKUP) do pliku .zip,
                  pomijając zbędne katalogi cache (node_modules, .venv, __pycache__, itp.).

.PARAMETER Action
    Tryb pracy: 'Prepare' lub 'Pack'.

.PARAMETER ProjectPath
    Bezwzględna ścieżka do katalogu głównego projektu.

.PARAMETER ConversationId
    Identyfikator bieżącej konwersacji Antigravity (wymagany dla -Action Prepare).

.PARAMETER ProjectName
    Nazwa projektu używana w nazwie archiwum .zip (domyślnie nazwa folderu z ProjectPath).

.PARAMETER OutputZipPath
    Opcjonalna pełna ścieżka docelowa pliku .zip. Jeśli nie podano, domyślnie:
    C:\dane\BACKUP\<YYYY-MM-DD_HH-mm>_<ProjectName>-antigravity.zip

.PARAMETER ExcludeDirs
    Lista nazw katalogów do pominięcia podczas pakowania.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("Prepare", "Pack")]
    [string]$Action,

    [Parameter(Mandatory = $true)]
    [string]$ProjectPath,

    [Parameter()]
    [string]$ConversationId = "",

    [Parameter()]
    [string]$ProjectName = "",

    [Parameter()]
    [string]$OutputZipPath = "",

    [Parameter()]
    [string[]]$ExcludeDirs = @(
        "node_modules",
        ".venv",
        "venv",
        "env",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        ".tox",
        ".next",
        ".nuxt",
        ".turbo",
        ".parcel-cache",
        ".sass-cache",
        ".cache",
        "coverage"
    ),

    [Parameter()]
    [string[]]$ExcludeFiles = @(
        ".DS_Store",
        "Thumbs.db"
    )
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Get-SafeName {
    param([string]$Name)
    $invalid = [System.IO.Path]::GetInvalidFileNameChars()
    $safe = $Name.Trim()
    foreach ($c in $invalid) {
        $safe = $safe.Replace($c, '-')
    }
    $safe = ($safe -replace '\s+', '-') -replace '-{2,}', '-'
    return $safe.Trim('-')
}

function Copy-DirectorySafe {
    param(
        [string]$Source,
        [string]$Destination,
        [System.Collections.Generic.List[string]]$Warnings
    )
    $copiedCount = 0
    if (-not (Test-Path -LiteralPath $Source)) {
        return $copiedCount
    }
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null

    $items = Get-ChildItem -LiteralPath $Source -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($item in $items) {
        $relPath = $item.FullName.Substring($Source.Length).TrimStart('\', '/')
        $targetPath = Join-Path $Destination $relPath
        try {
            if ($item.PSIsContainer) {
                if (-not (Test-Path -LiteralPath $targetPath)) {
                    New-Item -ItemType Directory -Path $targetPath -Force | Out-Null
                }
            }
            else {
                $parentDir = Split-Path -Path $targetPath -Parent
                if (-not (Test-Path -LiteralPath $parentDir)) {
                    New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
                }
                Copy-Item -LiteralPath $item.FullName -Destination $targetPath -Force -ErrorAction Stop
                $copiedCount++
            }
        }
        catch {
            $Warnings.Add("Nie udało się skopiować '$($item.FullName)': $($_.Exception.Message)")
        }
    }
    return $copiedCount
}

function Get-ProjectTree {
    param(
        [string]$RootPath,
        [string[]]$Excluded,
        [int]$MaxDepth = 3,
        [int]$MaxEntries = 150
    )
    $lines = New-Object System.Collections.Generic.List[string]
    $excludeSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($d in $Excluded) { [void]$excludeSet.Add($d) }
    [void]$excludeSet.Add(".git")
    [void]$excludeSet.Add("_MIGRATION_BACKUP")

    function Walk-Dir {
        param([string]$CurrentPath, [int]$Depth, [string]$Prefix)
        if ($Depth -gt $MaxDepth -or $lines.Count -ge $MaxEntries) { return }
        $children = Get-ChildItem -LiteralPath $CurrentPath -Force -ErrorAction SilentlyContinue |
            Sort-Object @{Expression = { -not $_.PSIsContainer } }, Name
        foreach ($child in $children) {
            if ($lines.Count -ge $MaxEntries) {
                $lines.Add("$Prefix... (obcięto powyżej $MaxEntries pozycji)")
                return
            }
            if ($child.PSIsContainer) {
                if ($excludeSet.Contains($child.Name)) {
                    $lines.Add("$Prefix[DIR] $($child.Name)/ (pominięto)")
                }
                else {
                    $lines.Add("$Prefix[DIR] $($child.Name)/")
                    Walk-Dir -CurrentPath $child.FullName -Depth ($Depth + 1) -Prefix ("$Prefix  ")
                }
            }
            else {
                $lines.Add("$Prefix$($child.Name)")
            }
        }
    }

    Walk-Dir -CurrentPath $RootPath -Depth 1 -Prefix ""
    return $lines.ToArray()
}

# Walidacja katalogu projektu
if (-not (Test-Path -LiteralPath $ProjectPath -PathType Container)) {
    throw "Katalog projektu nie istnieje: $ProjectPath"
}
$resolvedProjectPath = (Resolve-Path -LiteralPath $ProjectPath).Path.TrimEnd('\', '/')
if ([string]::IsNullOrWhiteSpace($ProjectName)) {
    $ProjectName = Split-Path -Path $resolvedProjectPath -Leaf
}

$warnings = New-Object System.Collections.Generic.List[string]
$backupDir = Join-Path $resolvedProjectPath "_MIGRATION_BACKUP"

if ($Action -eq "Prepare") {
    # Utwórz lub wyczyść _MIGRATION_BACKUP
    if (Test-Path -LiteralPath $backupDir) {
        Remove-Item -LiteralPath $backupDir -Recurse -Force
    }
    New-Item -ItemType Directory -Path $backupDir -Force | Out-Null

    $agyRoot = Join-Path $env:USERPROFILE ".gemini\antigravity"
    $copiedItems = New-Object System.Collections.Generic.List[object]

    # 1. Kopiowanie .gemini/antigravity/brain/<ConversationId>
    if (-not [string]::IsNullOrWhiteSpace($ConversationId)) {
        $brainSource = Join-Path (Join-Path $agyRoot "brain") $ConversationId
        if (Test-Path -LiteralPath $brainSource) {
            $brainDest = Join-Path (Join-Path $backupDir "antigravity_brain") $ConversationId
            $cnt = Copy-DirectorySafe -Source $brainSource -Destination $brainDest -Warnings $warnings
            $copiedItems.Add([PSCustomObject]@{
                Category   = "antigravity_brain"
                Source     = $brainSource
                Target     = $brainDest
                FilesCount = $cnt
            })
        }
        else {
            $warnings.Add("Nie znaleziono katalogu brain dla sesji: $brainSource")
        }

        # 2. Kopiowanie .gemini/antigravity/conversations powiązanych z ConversationId
        $convRoot = Join-Path $agyRoot "conversations"
        if (Test-Path -LiteralPath $convRoot) {
            $convMatches = Get-ChildItem -LiteralPath $convRoot -Force -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -like "*$ConversationId*" }
            if ($convMatches) {
                $convDestRoot = Join-Path $backupDir "antigravity_conversations"
                New-Item -ItemType Directory -Path $convDestRoot -Force | Out-Null
                $convFilesTotal = 0
                foreach ($m in $convMatches) {
                    $destItem = Join-Path $convDestRoot $m.Name
                    if ($m.PSIsContainer) {
                        $convFilesTotal += Copy-DirectorySafe -Source $m.FullName -Destination $destItem -Warnings $warnings
                    }
                    else {
                        try {
                            Copy-Item -LiteralPath $m.FullName -Destination $destItem -Force -ErrorAction Stop
                            $convFilesTotal++
                        }
                        catch {
                            $warnings.Add("Nie udało się skopiować '$($m.FullName)': $($_.Exception.Message)")
                        }
                    }
                }
                $copiedItems.Add([PSCustomObject]@{
                    Category   = "antigravity_conversations"
                    Source     = $convRoot
                    Target     = $convDestRoot
                    FilesCount = $convFilesTotal
                })
            }
            else {
                $warnings.Add("Nie znaleziono plików konwersacji pasujących do '$ConversationId' w: $convRoot")
            }
        }
        else {
            $warnings.Add("Nie znaleziono katalogu conversations: $convRoot")
        }
    }
    else {
        $warnings.Add("Nie podano -ConversationId; pominięto kopiowanie brain i conversations.")
    }

    # 3. Kopiowanie lokalnych reguł/skilli (.agent, .agents, _agent, _agents, .gemini, GEMINI.md, AGENTS.md)
    $localCustomNames = @(".agent", ".agents", "_agent", "_agents", ".gemini", "GEMINI.md", "AGENTS.md")
    $localDestRoot = Join-Path $backupDir "local_customizations"
    $localFound = New-Object System.Collections.Generic.List[string]
    $localFilesTotal = 0

    foreach ($name in $localCustomNames) {
        $src = Join-Path $resolvedProjectPath $name
        if (Test-Path -LiteralPath $src) {
            if (-not (Test-Path -LiteralPath $localDestRoot)) {
                New-Item -ItemType Directory -Path $localDestRoot -Force | Out-Null
            }
            $dst = Join-Path $localDestRoot $name
            if (Test-Path -LiteralPath $src -PathType Container) {
                $localFilesTotal += Copy-DirectorySafe -Source $src -Destination $dst -Warnings $warnings
            }
            else {
                try {
                    Copy-Item -LiteralPath $src -Destination $dst -Force -ErrorAction Stop
                    $localFilesTotal++
                }
                catch {
                    $warnings.Add("Nie udało się skopiować '$src': $($_.Exception.Message)")
                }
            }
            $localFound.Add($name)
        }
    }

    if ($localFound.Count -gt 0) {
        $copiedItems.Add([PSCustomObject]@{
            Category   = "local_customizations"
            Source     = ($localFound -join ", ")
            Target     = $localDestRoot
            FilesCount = $localFilesTotal
        })
    }

    $tree = Get-ProjectTree -RootPath $resolvedProjectPath -Excluded $ExcludeDirs

    $result = [PSCustomObject]@{
        Status             = "OK"
        Action             = "Prepare"
        ProjectPath        = $resolvedProjectPath
        ProjectName        = $ProjectName
        MigrationBackupDir = $backupDir
        HandoffContextPath = (Join-Path $backupDir "HANDOFF_CONTEXT.md")
        CopiedItems        = $copiedItems.ToArray()
        ProjectTree        = $tree
        Warnings           = $warnings.ToArray()
    }
    $result | ConvertTo-Json -Depth 6
    exit 0
}

if ($Action -eq "Pack") {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem

    $safeProjectName = Get-SafeName -Name $ProjectName
    if ([string]::IsNullOrWhiteSpace($safeProjectName)) {
        $safeProjectName = "projekt"
    }

    if ([string]::IsNullOrWhiteSpace($OutputZipPath)) {
        $stamp = Get-Date -Format "yyyy-MM-dd_HH-mm"
        $OutputZipPath = "C:\dane\BACKUP\${stamp}_${safeProjectName}-antigravity.zip"
    }

    # Jeśli użytkownik podał katalog zamiast pliku .zip, dopisz nazwę pliku
    if (-not $OutputZipPath.EndsWith(".zip", [System.StringComparison]::OrdinalIgnoreCase)) {
        $stamp = Get-Date -Format "yyyy-MM-dd_HH-mm"
        $OutputZipPath = Join-Path $OutputZipPath "${stamp}_${safeProjectName}-antigravity.zip"
    }

    $outputDir = Split-Path -Path $OutputZipPath -Parent
    if (-not [string]::IsNullOrWhiteSpace($outputDir) -and -not (Test-Path -LiteralPath $outputDir)) {
        New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    }

    $fullOutputZip = [System.IO.Path]::GetFullPath($OutputZipPath)
    if (Test-Path -LiteralPath $fullOutputZip) {
        Remove-Item -LiteralPath $fullOutputZip -Force
    }

    $excludeDirSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($d in $ExcludeDirs) { [void]$excludeDirSet.Add($d) }

    $excludeFileSet = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    foreach ($f in $ExcludeFiles) { [void]$excludeFileSet.Add($f) }

    $skippedDirs = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    $packedFiles = 0

    $zipStream = [System.IO.File]::Open($fullOutputZip, [System.IO.FileMode]::Create)
    $archive = New-Object System.IO.Compression.ZipArchive($zipStream, [System.IO.Compression.ZipArchiveMode]::Create, $false)

    try {
        $rootDirInfo = New-Object System.IO.DirectoryInfo($resolvedProjectPath)
        $stack = New-Object 'System.Collections.Generic.Stack[System.IO.DirectoryInfo]'
        $stack.Push($rootDirInfo)

        while ($stack.Count -gt 0) {
            $currentDir = $stack.Pop()

            # Podkatalogi
            $subDirs = @()
            try {
                $subDirs = $currentDir.GetDirectories()
            }
            catch {
                $warnings.Add("Brak dostępu do katalogu '$($currentDir.FullName)': $($_.Exception.Message)")
                continue
            }

            foreach ($sub in $subDirs) {
                if ($excludeDirSet.Contains($sub.Name)) {
                    $relSkip = $sub.FullName.Substring($resolvedProjectPath.Length).TrimStart('\', '/')
                    [void]$skippedDirs.Add($relSkip)
                }
                else {
                    $stack.Push($sub)
                }
            }

            # Pliki
            $files = @()
            try {
                $files = $currentDir.GetFiles()
            }
            catch {
                $warnings.Add("Brak dostępu do plików w '$($currentDir.FullName)': $($_.Exception.Message)")
                continue
            }

            foreach ($file in $files) {
                if ($file.FullName -ieq $fullOutputZip) { continue }
                if ($excludeFileSet.Contains($file.Name)) { continue }

                $relPath = $file.FullName.Substring($resolvedProjectPath.Length).TrimStart('\', '/')
                $entryName = $relPath.Replace('\', '/')

                try {
                    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                        $archive,
                        $file.FullName,
                        $entryName,
                        [System.IO.Compression.CompressionLevel]::Optimal
                    ) | Out-Null
                    $packedFiles++
                }
                catch {
                    $warnings.Add("Pominięto zablokowany/błędny plik '$relPath': $($_.Exception.Message)")
                }
            }
        }
    }
    finally {
        $archive.Dispose()
        $zipStream.Dispose()
    }

    $zipInfo = Get-Item -LiteralPath $fullOutputZip
    $sizeMB = [Math]::Round(($zipInfo.Length / 1MB), 2)

    $result = [PSCustomObject]@{
        Status        = "OK"
        Action        = "Pack"
        OutputZipPath = $fullOutputZip
        SizeBytes     = $zipInfo.Length
        SizeMB        = $sizeMB
        PackedFiles   = $packedFiles
        SkippedDirs   = @($skippedDirs)
        Warnings      = $warnings.ToArray()
    }
    $result | ConvertTo-Json -Depth 5
    exit 0
}
