#Requires -Version 7.2
param([string]$Sdk = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Dawanji\android-sdk" }),
      [switch]$ReuseAssets,
      [switch]$Unsigned)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath $PSScriptRoot
# Use the same release version as the checked-out desktop app, even during offline builds.
$version = (Get-Content -LiteralPath '..\dawanji-desktop\package.json' -Raw | ConvertFrom-Json).version
if ($version -notmatch '^([1-9][0-9]{0,3}|0)\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$') {
    throw "Expected a numeric release version, got $version"
}
$code = [long]$Matches[1] * 1000000 + [long]$Matches[2] * 1000 + [long]$Matches[3]
if ($code -lt 2 -or $code -gt 2100000000) { throw "Invalid Android versionCode $code" }
Write-Host "Android $version (versionCode $code)"
$bt = Join-Path $Sdk 'build-tools\36.0.0'
$android = Join-Path $Sdk 'platforms\android-36\android.jar'
$java = if ($env:JAVA_HOME) { $env:JAVA_HOME } else {
    ((& java -XshowSettings:properties -version 2>&1 | Out-String) -split 'java.home = ')[1].Split([char]10)[0].Trim()
}
foreach ($file in @($android,"$bt\aapt2.exe","$java\bin\javac.exe")) {
    if (!(Test-Path -LiteralPath $file)) { throw "Missing $file" }
}
$root = New-Item -Path "$PSScriptRoot\build" -ItemType Directory -Force
$assets = "$root\packed"
if (!$ReuseAssets -or !(Test-Path "$assets\assets\pets.json")) {
    if (!(Test-Path '..\..\pets\tiaotiao\ui\assets\pet.json')) {
        npm.cmd --prefix ..\..\pets\tiaotiao run assets:build
    }
    if (Test-Path -LiteralPath $assets) { Remove-Item -LiteralPath $assets -Recurse -Force }
    node pack.mjs $assets
}
node verify.mjs "$assets\assets"
# Compare Java modules to the last application tag when release history is available.
$changed = @()
if (Test-Path -LiteralPath '..\..\.git') {
    $base = git tag --merged HEAD --sort=-version:refname --list 'v[0-9]*' |
        Where-Object { $_ -match '^v\d+\.\d+\.\d+$' -and $_ -ne "v$version" } | Select-Object -First 1
    if ($base) {
        $changed = @(git diff --relative --name-only $base -- src tests) + @(git ls-files --others --exclude-standard -- src tests)
    }
}
foreach ($unit in 'Release','ChatTurns') {
    if ($changed -contains "src/$unit.java" -or $changed -contains "tests/${unit}Test.java") {
        & "$java\bin\javac.exe" --release 11 -encoding UTF-8 -d "$root\tests" "src/$unit.java" "tests/${unit}Test.java"
        & "$java\bin\java.exe" -ea -cp "$root\tests" "com.dsh.pet.dawanji.${unit}Test"
    }
}
$work = "$root\work"
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Path $work,"$work\classes","$work\dex" | Out-Null
& "$bt\aapt2.exe" compile --dir "$assets\res" -o "$work\res.zip"
& "$bt\aapt2.exe" link -I $android --manifest AndroidManifest.xml --version-name $version --version-code $code -o "$work\app.apk" --java $work "$work\res.zip"
$source = (Get-ChildItem -Path src,$work -Filter *.java -Recurse).FullName
& "$java\bin\javac.exe" --release 11 -encoding UTF-8 -classpath $android -d "$work\classes" $source
& "$java\bin\jar.exe" cf "$work\classes.jar" -C "$work\classes" .
& "$java\bin\java.exe" -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib $android --output "$work\dex" "$work\classes.jar"
# jar always emits '/' for nested assets, including on Windows.
& "$java\bin\jar.exe" u0f "$work\app.apk" -C "$work\dex" classes.dex -C $assets assets
& "$bt\zipalign.exe" -f -p 4 "$work\app.apk" "$work\aligned.apk"

function Test-AndroidPackage([string]$apk) {
    & "$bt\zipalign.exe" -c -p 4 $apk
    $metadata = (& "$bt\aapt2.exe" dump badging $apk)[0]
    if (!$metadata.Contains("name='com.dsh.pet.dawanji'") -or !$metadata.Contains("versionCode='$code'") -or !$metadata.Contains("versionName='$version'")) {
        throw "APK identity or version mismatch: $metadata"
    }
    $archive = [IO.Compression.ZipFile]::OpenRead($apk)
    try {
        foreach ($role in (Get-Content "$assets\assets\pets.json" -Raw | ConvertFrom-Json).pets) {
            foreach ($action in $role.clips.PSObject.Properties.Name) {
                $path = "assets/$($role.id)/$action.webp"
                if (!$archive.GetEntry($path).Length) { throw "Missing APK asset $path" }
            }
        }
    } finally { $archive.Dispose() }
}

if ($Unsigned) {
    Test-AndroidPackage "$work\aligned.apk"
    return
}
if ($env:GITHUB_ACTIONS -eq 'true') { throw 'CI must sign on the separate signing runner' }

# Separate local test identity. A missing password or key must not silently replace the other.
$keys = "$env:LOCALAPPDATA\Dawanji\android-test-signing"
New-Item -ItemType Directory -Force -Path $keys | Out-Null
$key = "$keys\pet.p12"
$pass = "$keys\password.dpapi"
try {
    if (!(Test-Path $key) -and !(Test-Path $pass)) {
        $env:PET_SIGN_PASS = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
        & "$java\bin\keytool.exe" -genkeypair -keystore $key -alias pet -keyalg RSA -keysize 3072 -validity 10950 -storetype PKCS12 -storepass:env PET_SIGN_PASS -dname 'CN=Dawanji Android Local Test'
        ConvertTo-SecureString $env:PET_SIGN_PASS -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $pass
    } else {
        $env:PET_SIGN_PASS = ConvertTo-SecureString (Get-Content $pass) | ConvertFrom-SecureString -AsPlainText
    }
    $signer = "$bt\lib\apksigner.jar"
    $apk = "$root\Dawanji-$version-android.apk"
    & "$java\bin\java.exe" -jar $signer sign --ks $key --ks-pass env:PET_SIGN_PASS --v4-signing-enabled false --out $apk "$work\aligned.apk"
} finally {
    Remove-Item Env:PET_SIGN_PASS -ErrorAction SilentlyContinue
}
& "$java\bin\java.exe" -jar $signer verify --verbose --print-certs $apk
Test-AndroidPackage $apk
Get-FileHash -LiteralPath $apk -Algorithm SHA256 | Format-List Hash,Path
