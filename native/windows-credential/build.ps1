$ErrorActionPreference = "Stop"

$RootDir = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$SrcFile = Join-Path $RootDir "native\windows-credential\src\credential.cc"
$OutDir = Join-Path $RootDir "native\windows-credential\build\Release"
$OutFile = Join-Path $OutDir "credential.node"

if ($env:OS -ne "Windows_NT") {
  Write-Host "skip Windows credential native build: only supported on Windows"
  exit 0
}

$NodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $NodeCommand) {
  throw "node is required to locate Node-API headers"
}

$NodeBin = $NodeCommand.Source
$NodeDir = Split-Path $NodeBin -Parent
$NodeVersion = node -p "process.versions.node"
$NodeIncludeCandidates = @(
  (Join-Path $NodeDir "include\node"),
  (Join-Path (Split-Path $NodeDir -Parent) "include\node"),
  (Join-Path $env:LOCALAPPDATA "node-gyp\Cache\$NodeVersion\include\node")
)

$NodeInclude = $NodeIncludeCandidates | Where-Object {
  Test-Path (Join-Path $_ "node_api.h")
} | Select-Object -First 1

if (-not $NodeInclude) {
  throw "node_api.h not found. checked: $($NodeIncludeCandidates -join ', ')"
}

$NodeLibCandidates = @(
  (Join-Path $NodeDir "node.lib"),
  (Join-Path (Split-Path $NodeDir -Parent) "node.lib")
)

$NodeLib = $NodeLibCandidates | Where-Object {
  Test-Path $_
} | Select-Object -First 1

if (-not $NodeLib) {
  throw "node.lib not found. checked: $($NodeLibCandidates -join ', ')"
}

$VsWhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $VsWhere)) {
  throw "vswhere.exe was not found"
}

$VsInstallPath = & $VsWhere `
  -latest `
  -products * `
  -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
  -property installationPath

if (-not $VsInstallPath) {
  throw "Visual Studio C++ build tools were not found"
}

$VsDevCmd = Join-Path $VsInstallPath "Common7\Tools\VsDevCmd.bat"
if (-not (Test-Path $VsDevCmd)) {
  throw "VsDevCmd.bat was not found at $VsDevCmd"
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$CompileCommand = @(
  "`"$VsDevCmd`"",
  "-arch=amd64",
  "&&",
  "cl",
  "/nologo",
  "/std:c++17",
  "/O2",
  "/EHsc",
  "/LD",
  "/DUNICODE",
  "/D_UNICODE",
  "/I`"$NodeInclude`"",
  "`"$SrcFile`"",
  "/link",
  "/OUT:`"$OutFile`"",
  "`"$NodeLib`""
) -join " "

cmd.exe /c $CompileCommand
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}

Write-Host "built $OutFile"
