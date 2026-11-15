$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
go run ./cmd/package-release -platform windows/amd64
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
