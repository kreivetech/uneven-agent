$ErrorActionPreference = "Stop"

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "        INSTALLING UNEVEN AI (STANDALONE)         " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

$Target = "win32-x64"

$InstallDir = "$env:USERPROFILE\.uneven\bin"
if (-not (Test-Path -Path $InstallDir)) {
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
}

$ExeDest = "$InstallDir\uneven-ai.exe"
$NodeDest = "$InstallDir\uneven_core.node"
$DownloadBase = "https://edge.uneven.dev/api/download"

Write-Host "-> Fetching binary for $Target..."
Invoke-WebRequest -Uri "$DownloadBase?target=$Target&asset=bin" -OutFile $ExeDest

Write-Host "-> Fetching native runtime module for $Target..."
Invoke-WebRequest -Uri "$DownloadBase?target=$Target&asset=node" -OutFile $NodeDest

# Setup User PATH
$UserPath = [Environment]::GetEnvironmentVariable("PATH", "User")
if ($UserPath -notlike "*$InstallDir*") {
    Write-Host "-> Adding $InstallDir to user PATH..."
    $NewPath = "$InstallDir;" + $UserPath
    [Environment]::SetEnvironmentVariable("PATH", $NewPath, "User")
    $env:PATH = "$InstallDir;" + $env:PATH
}

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host " ✨ Installation complete! Start a new terminal  " -ForegroundColor Green
Write-Host "    Then run: uneven-ai init                      " -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Cyan
