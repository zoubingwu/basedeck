$ErrorActionPreference = "Stop"

###############################################################################
# Package the public Windows download as a standard installer.
# - Build the stable Windows bundle so updater artifacts are generated.
# - Wrap Electrobun's setup bundle in an Inno Setup wizard installer.
# - Keep updater artifacts alongside the public archive for in-app updates.
###############################################################################

function Fail($message) {
  Write-Host "[windows-release] $message"
  exit 1
}

function Log($message) {
  Write-Host "[windows-release] $message"
}

function Resolve-IsccPath() {
  $command = Get-Command iscc.exe -ErrorAction SilentlyContinue
  if ($command) {
    return $command.Source
  }

  $candidates = @(
    (Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"),
    (Join-Path $env:ProgramFiles "Inno Setup 6\ISCC.exe")
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  return $null
}

function Ensure-IsccPath() {
  $isccPath = Resolve-IsccPath
  if ($isccPath) {
    return $isccPath
  }

  Log "installing Inno Setup"
  choco install innosetup --no-progress -y | Out-Host
  if ($LASTEXITCODE -ne 0) {
    Fail "failed to install Inno Setup"
  }

  $isccPath = Resolve-IsccPath
  if (-not $isccPath) {
    Fail "ISCC.exe was not found after installing Inno Setup"
  }

  return $isccPath
}

if ($env:OS -ne "Windows_NT") {
  Fail "Windows packaging only runs on Windows"
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Resolve-Path (Join-Path $ScriptDir "..")
$ArtifactsDir = Join-Path $ProjectRoot "artifacts"

function Sync-ElectrobunWindowsIconTool($packageName) {
  $sourceDir = Join-Path $ProjectRoot "node_modules\$packageName"
  if (-not (Test-Path $sourceDir)) {
    Fail "required Windows icon tool package is missing: $sourceDir"
  }

  $electrobunNodeModulesDir = Join-Path $ProjectRoot "node_modules\electrobun\node_modules"
  $destinationDir = Join-Path $electrobunNodeModulesDir $packageName

  New-Item -ItemType Directory -Path $electrobunNodeModulesDir -Force | Out-Null
  if (Test-Path $destinationDir) {
    Remove-Item $destinationDir -Recurse -Force
  }

  Copy-Item -Path $sourceDir -Destination $destinationDir -Recurse -Force
}

function Resolve-RceditPath() {
  $candidates = @(
    (Join-Path $ProjectRoot "node_modules\rcedit\bin\rcedit-x64.exe"),
    (Join-Path $ProjectRoot "node_modules\rcedit\bin\rcedit.exe")
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) {
      return $candidate
    }
  }

  Fail "rcedit executable was not found in node_modules"
}

function Apply-ExecutableIcon($targetPath, $rceditPath) {
  if (-not (Test-Path $targetPath)) {
    Fail "icon target executable was not found: $targetPath"
  }

  Log "embedding application icon into $targetPath"
  & $rceditPath $targetPath --set-icon $iconPath
  if ($LASTEXITCODE -ne 0) {
    Fail "failed to embed icon into $targetPath"
  }
}

$rawArch = $env:PROCESSOR_ARCHITECTURE
switch ($rawArch) {
  "AMD64" { $arch = "x64" }
  "ARM64" { $arch = "arm64" }
  default { Fail "unsupported Windows architecture: $rawArch" }
}

$platformPrefix = "stable-win-$arch"
$buildDir = Join-Path $ProjectRoot "build\$platformPrefix"
$iconPath = Join-Path $ProjectRoot "assets\icon.ico"
$packageJson = Get-Content (Join-Path $ProjectRoot "package.json") -Raw | ConvertFrom-Json
$appVersion = $packageJson.version
if (-not $appVersion) {
  Fail "could not read version from package.json"
}
if (-not (Test-Path $iconPath)) {
  Fail "Windows icon not found at $iconPath"
}

$publicInstallerBaseName = "BaseDeck-$appVersion-windows-$arch"
$publicInstallerPath = Join-Path $ArtifactsDir "$publicInstallerBaseName.exe"
$rceditPath = Resolve-RceditPath()

Log "cleaning previous Windows installer"
if (Test-Path $publicInstallerPath) {
  Remove-Item $publicInstallerPath -Force
}
if (Test-Path $buildDir) {
  Remove-Item $buildDir -Recurse -Force
}

Log "building stable Windows bundle"
Set-Location $ProjectRoot
Sync-ElectrobunWindowsIconTool "rcedit"
Sync-ElectrobunWindowsIconTool "cross-spawn-windows-exe"
bun run build:native:secret-store
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
vite build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
electrobun build --env=stable
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$appBundleDir = Get-ChildItem $buildDir -Directory | Select-Object -First 1
if (-not $appBundleDir) {
  Fail "built Windows app directory was not found in $buildDir"
}

$launcherPath = Join-Path $appBundleDir.FullName "bin\launcher.exe"
Apply-ExecutableIcon $launcherPath $rceditPath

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

$isccPath = Ensure-IsccPath
$workDir = Join-Path $env:TEMP "basedeck-release-$appVersion-$arch"
$bundleDir = Join-Path $workDir "bundle"
$shortcutScriptPath = Join-Path $workDir "create-shortcut.ps1"
$installerScriptPath = Join-Path $workDir "installer.iss"
$installerOutputDir = Join-Path $workDir "output"

if (Test-Path $workDir) {
  Remove-Item $workDir -Recurse -Force
}

New-Item -ItemType Directory -Path $bundleDir -Force | Out-Null
New-Item -ItemType Directory -Path $installerOutputDir -Force | Out-Null

Log "expanding Electrobun setup bundle"
Expand-Archive -LiteralPath $setupArchive.FullName -DestinationPath $bundleDir -Force

$setupExe = Get-ChildItem $bundleDir -File | Where-Object {
  $_.Name -like "*-Setup.exe"
} | Select-Object -First 1
if (-not $setupExe) {
  Fail "setup executable not found after expanding $($setupArchive.Name)"
}

Apply-ExecutableIcon $setupExe.FullName $rceditPath

$setupBundleDir = Join-Path $bundleDir ".installer"
if (-not (Test-Path $setupBundleDir)) {
  Fail "setup payload directory not found after expanding $($setupArchive.Name)"
}

$setupMetadataPath = Get-ChildItem $setupBundleDir -File | Where-Object {
  $_.Name -like "*.metadata.json"
} | Select-Object -First 1
if (-not $setupMetadataPath) {
  Fail "setup metadata file not found after expanding $($setupArchive.Name)"
}

$setupMetadata = Get-Content $setupMetadataPath.FullName -Raw | ConvertFrom-Json
$installIdentifier = [string]$setupMetadata.identifier
$installChannel = [string]$setupMetadata.channel
if ([string]::IsNullOrWhiteSpace($installIdentifier) -or [string]::IsNullOrWhiteSpace($installChannel)) {
  Fail "setup metadata did not include install identifier and channel"
}

$installedAppDir = "{localappdata}\$installIdentifier\$installChannel\app"
$installedLauncherPath = "$installedAppDir\bin\launcher.exe"
$shortcutScript = @'
param(
  [Parameter(Mandatory = $true)]
  [string]$ShortcutPath,
  [Parameter(Mandatory = $true)]
  [string]$TargetPath,
  [Parameter(Mandatory = $true)]
  [string]$WorkingDirectory
)

$shortcutDirectory = Split-Path -Parent $ShortcutPath
New-Item -ItemType Directory -Path $shortcutDirectory -Force | Out-Null

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($ShortcutPath)
$shortcut.TargetPath = $TargetPath
$shortcut.WorkingDirectory = $WorkingDirectory
$shortcut.IconLocation = $TargetPath
$shortcut.Save()
'@

Set-Content -Path $shortcutScriptPath -Value $shortcutScript -Encoding UTF8

$innoScript = @"
[Setup]
AppId={{com.zoubingwu.basedeck}}
AppName=BaseDeck
AppVersion=$appVersion
AppPublisher=BaseDeck
DefaultDirName={localappdata}\Programs\BaseDeck
CreateAppDir=no
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
SetupIconFile=$iconPath
Uninstallable=no
OutputDir=$installerOutputDir
OutputBaseFilename=$publicInstallerBaseName
Compression=lzma
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"

[Files]
Source: "$($setupExe.FullName)"; DestDir: "{tmp}\basedeck-installer"; Flags: deleteafterinstall
Source: "$setupBundleDir\*"; DestDir: "{tmp}\basedeck-installer\.installer"; Flags: deleteafterinstall recursesubdirs createallsubdirs
Source: "$shortcutScriptPath"; DestDir: "{tmp}\basedeck-installer"; Flags: deleteafterinstall

[Run]
Filename: "{tmp}\basedeck-installer\$($setupExe.Name)"; Flags: waituntilterminated runhidden
Filename: "powershell.exe"; Parameters: "-NoLogo -NoProfile -ExecutionPolicy Bypass -File ""{tmp}\basedeck-installer\create-shortcut.ps1"" -ShortcutPath ""{autoprograms}\BaseDeck.lnk"" -TargetPath ""$installedLauncherPath"" -WorkingDirectory ""$installedAppDir"""; Flags: runhidden
Filename: "powershell.exe"; Parameters: "-NoLogo -NoProfile -ExecutionPolicy Bypass -File ""{tmp}\basedeck-installer\create-shortcut.ps1"" -ShortcutPath ""{autodesktop}\BaseDeck.lnk"" -TargetPath ""$installedLauncherPath"" -WorkingDirectory ""$installedAppDir"""; Flags: runhidden; Tasks: desktopicon
"@

Set-Content -Path $installerScriptPath -Value $innoScript -Encoding UTF8

Log "building public installer $publicInstallerPath"
& $isccPath $installerScriptPath | Out-Host
if ($LASTEXITCODE -ne 0) {
  Fail "Inno Setup build failed"
}

$builtInstaller = Join-Path $installerOutputDir "$publicInstallerBaseName.exe"
if (-not (Test-Path $builtInstaller)) {
  Fail "public Windows installer was not created at $builtInstaller"
}

Move-Item -Path $builtInstaller -Destination $publicInstallerPath -Force

if (-not (Test-Path $publicInstallerPath)) {
  Fail "public Windows installer was not created at $publicInstallerPath"
}

Log "keeping updater artifacts for in-app updates"
if (Test-Path $buildDir) {
  Remove-Item $buildDir -Recurse -Force
}

Log "verified updater manifest $([System.IO.Path]::GetFileName($manifestPath))"
Log "verified updater tarball $($updateTarball.Name)"
Log "public Windows installer ready at $publicInstallerPath"
