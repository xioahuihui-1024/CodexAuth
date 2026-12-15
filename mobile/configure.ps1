# Run once as the Windows user who runs CapySwitch.
param([Parameter(Mandatory)][uri]$Origin)
$ErrorActionPreference='Stop'
if ($Origin.Scheme -ne 'https' -or $Origin.AbsolutePath -ne '/' -or $Origin.UserInfo -or $Origin.Query -or $Origin.Fragment) {
  throw 'Use the dedicated HTTPS origin only.'
}
Add-Type -AssemblyName System.Security
$dest = Join-Path $env:APPDATA 'coding-auth\mobile-relay.dpapi'
if (Test-Path -LiteralPath $dest) { throw 'Existing configuration found. Stop CapySwitch and back it up before replacing it.' }
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$key = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
$cfg = @{auth=$key;url=$Origin.AbsoluteUri} | ConvertTo-Json -Compress
$data = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($cfg),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
[IO.File]::WriteAllText($dest,[Convert]::ToBase64String($data))
$sha = [Security.Cryptography.SHA256]::Create()
try { $digest = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($key))).Replace('-','').ToLowerInvariant() } finally { $sha.Dispose() }
Write-Output "CAPY_HOST=$($Origin.Authority)"
Write-Output 'CAPY_PORT=19176'
Write-Output "CAPY_DIGEST=$digest"
