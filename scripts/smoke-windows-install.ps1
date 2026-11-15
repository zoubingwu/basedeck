param([Parameter(Mandatory = $true)][string]$Installer)

$ErrorActionPreference = "Stop"
if ($env:GITHUB_ACTIONS -ne "true") { throw "Run this installer check only on a disposable GitHub Actions runner." }
$installDir = Join-Path $env:RUNNER_TEMP "BaseDeck installer migration fixture"
$desktopDir = [Environment]::GetFolderPath("DesktopDirectory")
$shortcutPath = Join-Path $desktopDir "BaseDeck.lnk"
$shell = New-Object -ComObject WScript.Shell
New-Item -ItemType Directory -Force $desktopDir | Out-Null
if (Test-Path $shortcutPath) { throw "Refusing to replace a pre-existing desktop shortcut." }
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:WINDIR "System32\cmd.exe"
$shortcut.Save()
try {
  $process = Start-Process -FilePath $Installer -ArgumentList "/S /D=$installDir" -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Installer failed: $($process.ExitCode)" }
  $executable = Join-Path $installDir "BaseDeck.exe"
  if (-not (Test-Path $executable)) { throw "Native app missing after install." }
  $target = $shell.CreateShortcut($shortcutPath).TargetPath
  if ($target -ne $executable) { throw "Existing desktop shortcut still points at the old runtime." }
  $output = Join-Path $env:RUNNER_TEMP "basedeck-version.txt"
  $process = Start-Process -FilePath $executable -ArgumentList "--version" -RedirectStandardOutput $output -Wait -PassThru
  $expected = (Get-Content mygo.json -Raw | ConvertFrom-Json).version
  if ($process.ExitCode -ne 0 -or (Get-Content $output -Raw).Trim() -ne $expected) { throw "Installed app version check failed." }
  Write-Output "PASS: native Windows installer, path with spaces, existing shortcut migration and installed executable"
} finally {
  $uninstaller = Join-Path $installDir "Uninstall.exe"
  if (Test-Path $uninstaller) { Start-Process -FilePath $uninstaller -ArgumentList "/S" -Wait | Out-Null }
  if (Test-Path $shortcutPath) { Remove-Item $shortcutPath -Force }
}
