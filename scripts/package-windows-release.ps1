$ErrorActionPreference = "Stop"

###############################################################################
# Package the public Windows download as a versioned archive.
# - Build the stable Windows bundle so updater artifacts are generated.
# - Reuse Electrobun's setup archive as the public download archive.
# - Keep updater artifacts alongside the public archive for in-app updates.
###############################################################################

function Fail($message) {
  Write-Host "[windows-release] $message"
  exit 1
}

function Log($message) {
  Write-Host "[windows-release] $message"
}

if ($env:OS -ne "Windows_NT") {
  Fail "Windows packaging only runs on Windows"
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Resolve-Path (Join-Path $ScriptDir "..")
$ArtifactsDir = Join-Path $ProjectRoot "artifacts"

$rawArch = $env:PROCESSOR_ARCHITECTURE
switch ($rawArch) {
  "AMD64" { $arch = "x64" }
  "ARM64" { $arch = "arm64" }
  default { Fail "unsupported Windows architecture: $rawArch" }
}

$platformPrefix = "stable-win-$arch"
$buildDir = Join-Path $ProjectRoot "build\$platformPrefix"
$packageJson = Get-Content (Join-Path $ProjectRoot "package.json") -Raw | ConvertFrom-Json
$appVersion = $packageJson.version
if (-not $appVersion) {
  Fail "could not read version from package.json"
}

$archiveBaseName = "BaseDeck-$appVersion-windows-$arch"
$archivePath = Join-Path $ArtifactsDir "$archiveBaseName.zip"

Log "cleaning previous Windows archive"
if (Test-Path $archivePath) {
  Remove-Item $archivePath -Force
}
if (Test-Path $buildDir) {
  Remove-Item $buildDir -Recurse -Force
}

Log "building stable Windows bundle"
Set-Location $ProjectRoot
bun run build:native:secret-store
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
vite build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
electrobun build --env=stable
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$manifestPath = Join-Path $ArtifactsDir "$platformPrefix-update.json"
$updateTarball = Get-ChildItem $ArtifactsDir -File | Where-Object {
  $_.Name -like "$platformPrefix-*.tar.zst"
} | Select-Object -First 1
$setupArchive = Get-ChildItem $ArtifactsDir -File | Where-Object {
  $_.Name -like "$platformPrefix-*-Setup.zip"
} | Select-Object -First 1

if (-not (Test-Path $manifestPath)) {
  Fail "stable Windows update manifest not found at $manifestPath"
}

if (-not $updateTarball) {
  Fail "stable Windows update tarball not found in $ArtifactsDir"
}

if (-not $setupArchive) {
  Fail "stable Windows setup archive not found in $ArtifactsDir"
}

Log "creating public archive $archivePath"
Copy-Item $setupArchive.FullName $archivePath -Force

if (-not (Test-Path $archivePath)) {
  Fail "public Windows archive was not created at $archivePath"
}

Log "keeping updater artifacts for in-app updates"
if (Test-Path $buildDir) {
  Remove-Item $buildDir -Recurse -Force
}

Log "verified updater manifest $([System.IO.Path]::GetFileName($manifestPath))"
Log "verified updater tarball $($updateTarball.Name)"
Log "public Windows archive ready at $archivePath"
