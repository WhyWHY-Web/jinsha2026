# Windows PowerShell 5.1 / PowerShell 7. Key never goes on the command line.
$ErrorActionPreference = 'Stop'
$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'JinshaWorkbench\agent'
$target = Join-Path $directory 'zhipu-v1.dpapi'
$key = Read-Host 'Zhipu standard API key (hidden, Enter to cancel)' -AsSecureString
if ($null -eq $key -or !$key.Length) { return }
try {
  if ([Environment]::OSVersion.Platform -ne 'Win32NT') { throw 'Use JINSHA_ZHIPU_API_KEY on non-Windows services.' }
  $cipher = ConvertFrom-SecureString $key
  New-Item -ItemType Directory -Path $directory -Force | Out-Null
  [IO.File]::WriteAllText($target, $cipher, [Text.Encoding]::ASCII)
  Write-Output 'Saved for this Windows user. Reopen the assistant to use the new key.'
} finally { $key.Dispose() }
