[CmdletBinding()]
param([switch]$Publish)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location (Join-Path $PSScriptRoot '..')
$root = $PWD
$repo = 'xioahuihui-1024/CodexAuth'
$mobile = ([xml](Get-Content android/AndroidManifest.xml -Raw)).manifest.versionName
if ($mobile -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version' }
$commit = git rev-parse HEAD
if (git status --porcelain) { throw 'Use a clean checkout' }
if ($Publish -and (gh api "repos/$repo/commits/main" --jq .sha) -ne $commit) { throw 'Publish only main' }
$tools = (Resolve-Path $env:CAPY_ANDROID_TOOLS).Path
if ($tools.StartsWith("$pwd\", [StringComparison]::OrdinalIgnoreCase) -or $tools -eq $pwd.Path) {
    throw 'Use an external signing directory'
}
try { & ./android/build.ps1 } finally { Set-Location $root }
if ((git rev-parse HEAD) -ne $commit -or (git status --porcelain)) { throw 'Checkout changed' }
$dir = New-Item -ItemType Directory -Force -Path "release/android-$mobile"
$apk = "CapySwitch-Android-$mobile.apk"
Copy-Item -LiteralPath "$tools/build/CapySwitch.apk" -Destination "$dir/$apk"
Push-Location $dir
try {
    (Get-FileHash $apk).Hash.ToLowerInvariant() + '  ' + $apk | Set-Content -Encoding ascii SHA256SUMS.txt
    if ($Publish) {
        gh release create "android-v$mobile" $apk SHA256SUMS.txt --repo $repo --target $commit --latest=false --title "CapySwitch Android $mobile" --notes-file "../../docs/releases/android-$mobile.md"
    }
} finally { Pop-Location }
