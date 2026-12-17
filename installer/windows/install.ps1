# Installs (or updates) the Business Management Platform test install on this Windows machine.
# Safe to run again: it keeps the existing .env, data and passwords, and only reloads the images
# and applies any new database migrations. Run it through install.cmd (double-click).
# Not "Stop": Windows PowerShell 5.1 turns a native command's redirected stderr into a fatal error
# (docker info *> $null while Docker is still starting). Every step checks its exit code instead.
$ErrorActionPreference = "Continue"
Set-Location -LiteralPath $PSScriptRoot

function Fail($message) {
    Write-Host ""
    Write-Host $message -ForegroundColor Red
    Write-Host ""
    Read-Host "Press Enter to close"
    exit 1
}

# Native commands report failure through the exit code, not an exception.
function Run([string]$what) {
    if ($LASTEXITCODE -ne 0) { Fail "Step failed: $what (exit code $LASTEXITCODE). See the messages above." }
}

function New-Secret([int]$length) {
    $chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789".ToCharArray()
    $bytes = New-Object byte[] $length
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

Write-Host "Business Management Platform - test install" -ForegroundColor Cyan
Write-Host ""

if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
    Fail "This package is built for Intel/AMD (x64) Windows. This machine reports '$env:PROCESSOR_ARCHITECTURE'."
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail "Docker Desktop is not installed. Install it from https://www.docker.com/products/docker-desktop/ , start it once, then run install.cmd again."
}
if (-not (Test-Path "images.tar")) { Fail "images.tar is missing. Unzip the whole package into one folder and run install.cmd from there." }

docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Host "Starting Docker Desktop..."
    $dockerExe = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
    if (Test-Path $dockerExe) { Start-Process $dockerExe }
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Seconds 5
        docker info *> $null
        if ($LASTEXITCODE -eq 0) { break }
    }
    if ($LASTEXITCODE -ne 0) { Fail "Docker Desktop did not start within 5 minutes. Start it by hand, wait until it says 'Engine running', then run install.cmd again." }
}

$firstInstall = -not (Test-Path ".env")
if ($firstInstall) {
    $seedPassword = New-Secret 16
    $lines = @(
        "POSTGRES_PASSWORD=$(New-Secret 24)",
        "MINIO_ROOT_PASSWORD=$(New-Secret 24)",
        "ACCESS_TOKEN_SECRET=$(New-Secret 48)",
        "SEED_USER_PASSWORD=$seedPassword",
        "WEB_PORT=3000",
        "MAIL_PORT=8025"
    )
    # ASCII, not PowerShell 5's UTF-8-with-BOM, which docker compose would misread.
    Set-Content -Path ".env" -Value $lines -Encoding Ascii
    Write-Host "Created .env with new random passwords."
}
$envValues = @{}
Get-Content ".env" | ForEach-Object { if ($_ -match "^([^#=]+)=(.*)$") { $envValues[$matches[1]] = $matches[2] } }
$webPort = $envValues["WEB_PORT"]; if (-not $webPort) { $webPort = "3000" }
New-Item -ItemType Directory -Force -Path "businesses" | Out-Null

Write-Host "Loading the application images (a few minutes the first time)..."
docker load -i images.tar; Run "load images"

Write-Host "Starting the database, cache and file storage..."
docker compose up -d --wait postgres redis minio mailhog; Run "start infrastructure"

Write-Host "Applying database migrations..."
docker compose run --rm --no-deps server sh -c "cd packages/database && node_modules/.bin/prisma migrate deploy"; Run "database migrations"

if ($firstInstall) {
    Write-Host "Adding the demo users..."
    docker compose run --rm --no-deps server sh -c "cd packages/database && node_modules/.bin/tsx prisma/seed.ts"; Run "demo users"
}

Write-Host "Starting the application..."
docker compose up -d; Run "start application"

$url = "http://localhost:$webPort"
Write-Host "Waiting for $url ..."
$up = $false
for ($i = 0; $i -lt 60 -and -not $up; $i++) {
    try { Invoke-WebRequest -Uri "$url/api/v1/health/ready" -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop | Out-Null; $up = $true }
    catch { Start-Sleep -Seconds 3 }
}
if (-not $up) { Fail "The application did not become ready. Run 'docker compose logs server web' in this folder to see why." }

Write-Host ""
Write-Host "Ready: $url" -ForegroundColor Green
Write-Host "Sign in as superadmin@bmp.local (also admin@, tender.manager@, estimator@, purchase.manager@,"
Write-Host "accounts@, project.manager@, viewer@ - all @bmp.local) with password: $($envValues['SEED_USER_PASSWORD'])"
Write-Host "Emails the app sends appear at http://localhost:$($envValues['MAIL_PORT'])"
Write-Host ""
Start-Process $url
Read-Host "Press Enter to close"
