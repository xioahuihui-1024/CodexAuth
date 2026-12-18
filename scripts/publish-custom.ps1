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
python -X utf8 scripts/check-release.py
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
if ($Publish) {
    $last = gh api "repos/$repo/releases/latest" --jq .tag_name
    if ($last -notmatch '^capyswitch-v(\d+\.\d+\.\d+)$' -or [version]$version -le [version]$Matches[1]) { throw 'Increase the release version' }
    $previous = gh api "repos/$repo/contents/android/AndroidManifest.xml?ref=$last" -H 'Accept: application/vnd.github.raw+json'
    $oldCode = [int]([xml]($previous -join [Environment]::NewLine)).manifest.versionCode
    $newCode = [int]([xml](Get-Content android/AndroidManifest.xml -Raw)).manifest.versionCode
    if ($newCode -le $oldCode) { throw 'Increase Android versionCode' }
}
cargo fmt --manifest-path src-tauri/Cargo.toml --check
$savedLocal = $env:LOCALAPPDATA
try {
    $env:LOCALAPPDATA = (New-Item -ItemType Directory -Force -Path 'src-tauri/target/tmp').FullName
    npm.cmd run test:tauri
} finally { $env:LOCALAPPDATA = $savedLocal }
npm.cmd run test:ui
node scripts/test-mobile.mjs
$env:CARGO_ENCODED_RUSTFLAGS = @("--remap-path-prefix=$env:USERPROFILE=/build","--remap-path-prefix=$($env:USERPROFILE.Replace('\','/'))=/build") -join [char]31
npm.cmd run build:tauri -- --bundles nsis -- --locked
$root = $PWD
try { & ./android/build.ps1 } finally { Set-Location $root }
$binary = Get-Item src-tauri/target/release/CapySwitch.exe
if ($binary.VersionInfo.ProductVersion -ne $version) { throw 'Incorrect Windows binary' }
$bt = Join-Path $tools 'build-tools/35.0.0'
$cert = & "$bt/apksigner.bat" verify --print-certs "$tools/build/CapySwitch.apk"
if (-not ($cert -match 'certificate SHA-256 digest: c945486f820e35dfce4d172fc655e5beda60461ddc79ee618ccf782ad3f1f6d5')) { throw 'Signing certificate mismatch' }
$manifest = & "$bt/aapt.exe" dump badging "$tools/build/CapySwitch.apk"
if (!$manifest[0].Contains("versionName='$version'")) { throw 'Incorrect mobile binary' }
$dir = New-Item -ItemType Directory -Force -Path "release/custom-$version"
$exe = "CapySwitch-Setup-$version.exe"
$apk = "CapySwitch-Android-$mobile.apk"
Copy-Item -LiteralPath "src-tauri/target/release/bundle/nsis/CapySwitch_${version}_x64-setup.exe" -Destination "$dir/$exe"
Copy-Item -LiteralPath "$tools/build/CapySwitch.apk" -Destination "$dir/$apk"
if ((git rev-parse HEAD) -ne $commit -or (git status --porcelain)) { throw 'Checkout changed' }
python -X utf8 scripts/check-release.py --local
Push-Location $dir
try {
    @($exe,$apk) | ForEach-Object { (Get-FileHash -LiteralPath $_).Hash.ToLowerInvariant() + '  ' + $_ } |
        Set-Content -Encoding ascii SHA256SUMS.txt
    if ($Publish) {
        # Sign the filename (including version) and installer digest using the local non-exportable key.
        $rsa = [Security.Cryptography.RSACng]::new([Security.Cryptography.CngKey]::Open('CapySwitch.Release.Windows.RSA3072'))
        try {
            $expectedKey = (Get-Content ../../src-tauri/src/update-public.txt -Raw).Trim()
            if ($rsa.PSObject.Methods.Name -contains 'ExportRSAPublicKey') {
                $actualKey = [Convert]::ToBase64String($rsa.ExportRSAPublicKey())
                if ($actualKey -cne $expectedKey) { throw 'Unexpected signing key' }
            } else {
                # Windows PowerShell 5.1 (.NET Framework) lacks ExportRSAPublicKey.
                # Compare the RSA modulus parsed from the published SubjectPublicKeyInfo.
                $modulus = [BitConverter]::ToString($rsa.ExportParameters($false).Modulus).Replace('-', '').ToLowerInvariant()
                $keyFile = [IO.Path]::GetTempFileName()
                try {
                    [IO.File]::WriteAllBytes($keyFile, [Convert]::FromBase64String($expectedKey))
                    $published = (& openssl rsa -pubin -inform DER -in $keyFile -modulus -noout 2>$null)
                    if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect the published signing key' }
                    if (($published -replace '^Modulus=', '').ToLowerInvariant() -cne $modulus) { throw 'Unexpected signing key' }
                } finally { Remove-Item -LiteralPath $keyFile -Force -ErrorAction SilentlyContinue }
            }
            $message = [Text.Encoding]::ASCII.GetBytes("$exe " + (Get-FileHash $exe).Hash.ToLowerInvariant())
            $signature = [Convert]::ToBase64String($rsa.SignData($message,'SHA256',[Security.Cryptography.RSASignaturePadding]::Pkcs1))
        } finally { $rsa.Dispose() }
        $notes = (Get-Content ../../docs/custom-release.md -Raw) + [Environment]::NewLine + "<!-- capyswitch-rsa:$signature -->"
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText((Join-Path (Get-Location) 'notes.md'), $notes, $utf8)
        gh release create "capyswitch-v$version" $exe $apk SHA256SUMS.txt --repo $repo --target $commit --draft --title "CapySwitch $version · Windows + Android" --notes-file notes.md
        $id = gh api "repos/$repo/releases?per_page=100" | ConvertFrom-Json | ForEach-Object { $_ } | Where-Object { $_.draft -and $_.tag_name -eq "capyswitch-v$version" } | Select-Object -ExpandProperty id
        if (!$id) { throw 'Draft not found' }
        gh workflow run custom.yml --repo $repo --ref main -f "draft=$id"
    }
} finally { Pop-Location }
