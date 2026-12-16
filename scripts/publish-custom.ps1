# PowerShell 7. Build on the signing machine. Only the three named assets leave it.
[CmdletBinding()]
param([switch]$Publish)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location (Join-Path $PSScriptRoot '..')
$repo = 'xioahuihui-1024/CodexAuth'
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$mobile = ([xml](Get-Content android/AndroidManifest.xml -Raw)).manifest.versionName
foreach ($number in @($version,$mobile)) {
    if ($number -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version' }
}
if ((Get-Content src-tauri/tauri.conf.json -Raw | ConvertFrom-Json).version -ne $version) { throw 'Version mismatch' }
$commit = git rev-parse HEAD
if (git status --porcelain) { throw 'Use a clean checkout' }
if ($Publish) {
    $main = gh api "repos/$repo/commits/main" --jq .sha
    if ($main -ne $commit) { throw 'Publish only the verified main commit' }
}
$tools = (Resolve-Path $env:CAPY_ANDROID_TOOLS).Path
if ($tools.StartsWith("$pwd\", [StringComparison]::OrdinalIgnoreCase) -or $tools -eq $pwd.Path) {
    throw 'Keep Android tools and signing files outside the checkout'
}
npm.cmd run test:tauri
npm.cmd run test:ui
node scripts/test-mobile.mjs
$env:CARGO_ENCODED_RUSTFLAGS = @("--remap-path-prefix=$env:USERPROFILE=/build","--remap-path-prefix=$($env:USERPROFILE.Replace('\','/'))=/build") -join [char]31
npm.cmd run build:tauri -- --bundles nsis -- --locked
$root = $PWD
try { & ./android/build.ps1 } finally { Set-Location $root }
$dir = New-Item -ItemType Directory -Force -Path "release/custom-$version"
$exe = "CapySwitch-Setup-$version.exe"
$apk = "CapySwitch-Android-$mobile.apk"
Copy-Item -LiteralPath "src-tauri/target/release/bundle/nsis/CapySwitch_${version}_x64-setup.exe" -Destination "$dir/$exe"
Copy-Item -LiteralPath "$tools/build/CapySwitch.apk" -Destination "$dir/$apk"
if ((git rev-parse HEAD) -ne $commit -or (git status --porcelain)) { throw 'Checkout changed' }
Push-Location $dir
try {
    @($exe,$apk) | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash.ToLowerInvariant() + '  ' + $_ } |
        Set-Content -Encoding ascii SHA256SUMS.txt
    if ($Publish) {
        gh release create "capyswitch-v$version" $exe $apk SHA256SUMS.txt --repo $repo --target $commit --latest --title "CapySwitch $version · Windows + Android $mobile" --notes-file ../../docs/custom-release.md
    }
} finally { Pop-Location }
