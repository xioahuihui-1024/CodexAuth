$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$tools=(Resolve-Path $env:CAPY_ANDROID_TOOLS).Path
$env:JAVA_HOME="$tools\jdk"
$env:Path="$env:JAVA_HOME\bin;$env:Path"
$bt="$tools\build-tools\35.0.0"
$android="$tools\platforms\android-36\android.jar"
$stdlib="$tools\k21\kotlinc\lib\kotlin-stdlib.jar"
$out="$tools\build"
New-Item -ItemType Directory -Path $out -Force | Out-Null
function Assert-Result { if($LASTEXITCODE -ne 0){throw "Build failed $LASTEXITCODE"} }
if((Get-FileHash "$tools\zxing.jar").Hash -ne '8D8064C1636FDAEF7189DD9055C7D59950A8940A12F2293956446EC3C109FD82'){throw 'ZXing checksum'}
& "$env:JAVA_HOME\bin\java.exe" -cp "$tools\k21\kotlinc\lib\*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -kotlin-home "$tools\k21\kotlinc" src -jvm-target 1.8 -classpath "$android;$tools\zxing.jar" -d "$out\app.jar"
Assert-Result
& "$bt\aapt2.exe" compile --dir res -o "$out\res.zip"
Assert-Result
& "$bt\aapt2.exe" link -I $android --manifest AndroidManifest.xml -A assets -o "$out\raw.apk" "$out\res.zip"
Assert-Result
& "$env:JAVA_HOME\bin\java.exe" -cp "$tools\r8.jar" com.android.tools.r8.D8 --min-api 26 --lib $android "$out\app.jar" $stdlib "$tools\zxing.jar" --output $out
Assert-Result
Push-Location $out
try{
 & "$bt\aapt.exe" add raw.apk classes.dex
 Assert-Result
 & "$bt\zipalign.exe" -f -p 4 raw.apk aligned.apk
 Assert-Result
 $secure=Get-Content -LiteralPath "$tools\sign.dpapi" | ConvertTo-SecureString
 $bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
 try{$env:CAPY_SIGN=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
 & "$bt\apksigner.bat" sign --ks "$tools\pocket.jks" --ks-pass env:CAPY_SIGN --out CapySwitch.apk aligned.apk
 Assert-Result
 & "$bt\apksigner.bat" verify --verbose CapySwitch.apk
 Assert-Result
}finally{Remove-Item Env:CAPY_SIGN -ErrorAction SilentlyContinue;Pop-Location}
