param(
  [Parameter(Mandatory = $true)]
  [string]$Action,
  [Parameter(Mandatory = $true)]
  [string]$Service,
  [Parameter(Mandatory = $true)]
  [string]$Account,
  [string]$Value = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$typeDefinition = @"
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CredentialRecord {
  public UInt32 Flags;
  public UInt32 Type;
  public string TargetName;
  public string Comment;
  public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
  public UInt32 CredentialBlobSize;
  public IntPtr CredentialBlob;
  public UInt32 Persist;
  public UInt32 AttributeCount;
  public IntPtr Attributes;
  public string TargetAlias;
  public string UserName;
}

public static class CredentialNative {
  [DllImport("Advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "CredWriteW", SetLastError = true)]
  public static extern bool CredWrite(ref CredentialRecord credential, UInt32 flags);

  [DllImport("Advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "CredReadW", SetLastError = true)]
  public static extern bool CredRead(string target, UInt32 type, UInt32 flags, out IntPtr credentialPtr);

  [DllImport("Advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "CredDeleteW", SetLastError = true)]
  public static extern bool CredDelete(string target, UInt32 type, UInt32 flags);

  [DllImport("Advapi32.dll", EntryPoint = "CredFree", SetLastError = false)]
  public static extern void CredFree(IntPtr credentialPtr);
}
"@

if (-not ([System.Management.Automation.PSTypeName]'CredentialNative').Type) {
  Add-Type -TypeDefinition $typeDefinition | Out-Null
}

$credentialType = 1
$persistLocalMachine = 2
$namespacePrefix = "BaseDeck"

function Write-Failure([string]$code, [string]$message) {
  [Console]::Error.WriteLine("$code|$message")
  exit 1
}

function Get-ErrorCode([int]$win32Error) {
  switch ($win32Error) {
    1168 { return "SECRET_NOT_FOUND" }
    1312 { return "SECRET_STORE_UNAVAILABLE" }
    2250 { return "SECRET_STORE_UNAVAILABLE" }
    default { return "SECRET_STORE_INTERNAL" }
  }
}

function Get-Win32Message([int]$win32Error) {
  return ([ComponentModel.Win32Exception]::new($win32Error)).Message
}

function Get-TargetName([string]$service, [string]$account) {
  return ('{0}:{1}:{2}:{3}:{4}' -f $namespacePrefix, $service.Length, $service, $account.Length, $account)
}

function Set-Secret([string]$service, [string]$account, [string]$secretValue) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($secretValue)
  $blob = [System.IntPtr]::Zero

  try {
    if ($bytes.Length -gt 0) {
      $blob = [System.Runtime.InteropServices.Marshal]::AllocHGlobal($bytes.Length)
      [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $blob, $bytes.Length)
    }

    $credential = New-Object CredentialRecord
    $credential.Type = $credentialType
    $credential.TargetName = Get-TargetName $service $account
    $credential.UserName = $account
    $credential.CredentialBlobSize = $bytes.Length
    $credential.CredentialBlob = $blob
    $credential.Persist = $persistLocalMachine

    if (-not [CredentialNative]::CredWrite([ref]$credential, 0)) {
      $win32Error = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
      $win32Message = Get-Win32Message $win32Error
      $message = "CredWrite failed ($win32Error): $win32Message"
      Write-Failure (Get-ErrorCode $win32Error) $message
    }
  } finally {
    if ($blob -ne [System.IntPtr]::Zero) {
      [System.Runtime.InteropServices.Marshal]::FreeHGlobal($blob)
    }
  }
}

function Get-Secret([string]$service, [string]$account) {
  $credentialPtr = [System.IntPtr]::Zero
  $targetName = Get-TargetName $service $account
  $secretValue = ""

  if (-not [CredentialNative]::CredRead($targetName, $credentialType, 0, [ref]$credentialPtr)) {
    $win32Error = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    $win32Message = Get-Win32Message $win32Error
    $message = "CredRead failed ($win32Error): $win32Message"
    Write-Failure (Get-ErrorCode $win32Error) $message
  }

  try {
    $credential = [System.Runtime.InteropServices.Marshal]::PtrToStructure(
      $credentialPtr,
      [type][CredentialRecord]
    )

    if ($credential.CredentialBlobSize -gt 0) {
      $bytes = New-Object byte[] $credential.CredentialBlobSize
      [System.Runtime.InteropServices.Marshal]::Copy(
        $credential.CredentialBlob,
        $bytes,
        0,
        $credential.CredentialBlobSize
      )
      $secretValue = [System.Text.Encoding]::UTF8.GetString($bytes)
    }
  } finally {
    if ($credentialPtr -ne [System.IntPtr]::Zero) {
      [CredentialNative]::CredFree($credentialPtr)
    }
  }

  [Console]::Out.Write($secretValue)
}

function Remove-Secret([string]$service, [string]$account) {
  $targetName = Get-TargetName $service $account
  if (-not [CredentialNative]::CredDelete($targetName, $credentialType, 0)) {
    $win32Error = [System.Runtime.InteropServices.Marshal]::GetLastWin32Error()
    $win32Message = Get-Win32Message $win32Error
    $message = "CredDelete failed ($win32Error): $win32Message"
    Write-Failure (Get-ErrorCode $win32Error) $message
  }
}

switch ($Action.Trim().ToLowerInvariant()) {
  "set" { Set-Secret $Service $Account $Value }
  "get" { Get-Secret $Service $Account }
  "delete" { Remove-Secret $Service $Account }
  default { Write-Failure "SECRET_STORE_INTERNAL" "unknown action: $Action" }
}
