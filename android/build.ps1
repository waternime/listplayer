[CmdletBinding()]
param(
    [string]$SdkRoot = $env:ANDROID_HOME,
    [string]$JdkRoot = $env:JAVA_HOME,
    [string]$BuildTools = $env:ANDROID_BUILD_TOOLS,
    [string]$Platform = 'android-36'
)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$androidSdkDefault = "${env:ProgramFiles(x86)}\Android\android-sdk"
if (!$SdkRoot -or !(Test-Path "$SdkRoot\platforms\$Platform\android.jar")) {
    $SdkRoot = @($env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\Android\Sdk", $androidSdkDefault) |
        Where-Object { $_ -and (Test-Path "$_\platforms\$Platform\android.jar") } | Select-Object -First 1
}
if (!$JdkRoot -or !(Test-Path "$JdkRoot\bin\javac.exe")) {
    $JdkRoot = Get-ChildItem "${env:ProgramFiles(x86)}\Android\openjdk" -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (!$BuildTools -and $SdkRoot) {
    $BuildTools = Get-ChildItem "$SdkRoot\build-tools" -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1 -ExpandProperty FullName
}
if (!$BuildTools) {
    $cachedTools = Join-Path $env:LOCALAPPDATA 'ListPlayerBuild\android-15'
    if (Test-Path "$cachedTools\lib\d8.jar") { $BuildTools = $cachedTools }
}
if (!$SdkRoot -or !$JdkRoot -or !$BuildTools -or !(Test-Path "$BuildTools\lib\d8.jar")) {
    throw 'Set -SdkRoot, -JdkRoot and -BuildTools to an Android SDK with platform 36, JDK 17+, and Android build-tools 35+.'
}
if (!(Test-Path "$project\web\index.html")) { throw 'The shared web/index.html is missing.' }

function Invoke-Checked ([string]$Binary, [string[]]$CommandArgs) {
    & $Binary @CommandArgs
    if ($LASTEXITCODE -ne 0) { throw "$Binary exited with code $LASTEXITCODE." }
}

$build = Join-Path ([System.IO.Path]::GetTempPath()) ("sela-android-" + [guid]::NewGuid().ToString('N'))
$sdkJar = Join-Path $SdkRoot "platforms\$Platform\android.jar"
$java = Join-Path $JdkRoot 'bin\java.exe'
$signDir = Join-Path $env:LOCALAPPDATA 'Sela\signing'
$keystore = Join-Path $signDir 'sela.p12'
$passwordFile = Join-Path $signDir 'keystore-password.txt'
$dist = Join-Path $project 'dist'
$apk = Join-Path $dist 'ListPlayer-Android.apk'
$codecVersion = '3.7.8'
$codecHash = 'ee3392ee90b8dc36bee683191aed1c77a250e8329b8688630d05f8f9486ed726'
$codecCache = Join-Path $env:LOCALAPPDATA 'ListPlayerBuild'
$codecArchive = Join-Path $codecCache "libvlc-all-$codecVersion.aar"

if (!(Test-Path -LiteralPath $codecArchive) -or (Get-FileHash -LiteralPath $codecArchive).Hash -ne $codecHash) {
    New-Item -ItemType Directory -Force $codecCache | Out-Null
    $download = "$codecArchive.$([guid]::NewGuid()).part"
    try {
        curl.exe --fail --location --retry 3 --silent --show-error "https://repo.maven.apache.org/maven2/org/videolan/android/libvlc-all/$codecVersion/libvlc-all-$codecVersion.aar" --output $download
        if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $download).Hash -ne $codecHash) {
            throw 'LibVLC download failed checksum verification.'
        }
        Move-Item -LiteralPath $download -Destination $codecArchive -Force
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download -Force }
    }
}

try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    New-Item -ItemType Directory -Force "$build\assets", "$build\classes", "$build\dex", $dist, $signDir | Out-Null
    $codecZip = [System.IO.Compression.ZipFile]::OpenRead($codecArchive)
    try {
        $codecClasses = Join-Path $build 'libvlc-classes.jar'
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($codecZip.GetEntry('classes.jar'), $codecClasses)
        foreach ($abi in @('arm64-v8a','armeabi-v7a')) {
            foreach ($name in @('libc++_shared.so','libvlc.so','libvlcjni.so')) {
                $member = $codecZip.GetEntry("jni/$abi/$name")
                if ($null -eq $member) { throw "LibVLC is missing $abi/$name" }
                $native = Join-Path $build "lib/$abi/$name"
                New-Item -ItemType Directory -Force (Split-Path $native) | Out-Null
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($member, $native)
            }
        }
    } finally { $codecZip.Dispose() }
    Copy-Item -Path "$project\web\*" -Destination "$build\assets" -Recurse
    Copy-Item -LiteralPath "$PSScriptRoot\host.js" -Destination "$build\assets\host.js" -Force
    New-Item -ItemType Directory -Force "$build\assets\licenses" | Out-Null
    Copy-Item -LiteralPath "$project\LICENSE" -Destination "$build\assets\licenses\LICENSE.txt"
    Copy-Item -LiteralPath "$project\THIRD_PARTY_NOTICES.md" -Destination "$build\assets\licenses\THIRD_PARTY_NOTICES.md"
    Copy-Item -LiteralPath "$PSScriptRoot\LGPL-2.1.txt" -Destination "$build\assets\licenses\LGPL-2.1.txt"

    Invoke-Checked "$BuildTools\aapt2.exe" @('compile','--no-crunch','--dir',"$PSScriptRoot\res",'-o',"$build\resources.zip")
    Invoke-Checked "$BuildTools\aapt2.exe" @('link','-o',"$build\unsigned.apk",'-I',$sdkJar,
        '--manifest',"$PSScriptRoot\AndroidManifest.xml",'-A',"$build\assets","$build\resources.zip")
    $sources = @(Get-ChildItem "$PSScriptRoot\src" -Filter '*.java' -Recurse | Select-Object -ExpandProperty FullName)
    Invoke-Checked "$JdkRoot\bin\javac.exe" (@('--release','8','-encoding','UTF-8','-classpath',"$sdkJar;$codecClasses",
        '-d',"$build\classes") + $sources)
    Invoke-Checked "$JdkRoot\bin\jar.exe" @('cf',"$build\compiled.jar",'-C',"$build\classes",'.')
    Invoke-Checked $java @('-cp',"$BuildTools\lib\d8.jar",'com.android.tools.r8.D8','--release','--min-api','26',
        '--lib',$sdkJar,'--output',"$build\dex","$build\compiled.jar",$codecClasses)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::Open("$build\unsigned.apk", 'Update')
    try {
        foreach ($dex in @(Get-ChildItem -LiteralPath "$build\dex" -Filter 'classes*.dex')) {
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip, $dex.FullName, $dex.Name, 'NoCompression') | Out-Null
        }
        foreach ($abi in @('arm64-v8a','armeabi-v7a')) {
            foreach ($name in @('libc++_shared.so','libvlc.so','libvlcjni.so')) {
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                    $zip, "$build\lib\$abi\$name", "lib/$abi/$name", 'Optimal') | Out-Null
            }
        }
    } finally { $zip.Dispose() }
    Invoke-Checked "$BuildTools\zipalign.exe" @('-f','4',"$build\unsigned.apk","$build\aligned.apk")

    if (!(Test-Path $keystore)) {
        if (!(Test-Path $passwordFile)) {
            $secret = New-Object byte[] 32
            $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($secret) } finally { $rng.Dispose() }
            [System.IO.File]::WriteAllText($passwordFile, [Convert]::ToBase64String($secret))
        }
        Invoke-Checked "$JdkRoot\bin\keytool.exe" @('-genkeypair','-noprompt','-storetype','PKCS12',
            '-keystore',$keystore,'-storepass:file',$passwordFile,'-alias','sela','-keyalg','RSA',
            '-keysize','3072','-validity','10000','-dname','CN=Sela Personal')
    }
    if (!(Test-Path $passwordFile)) { throw "Signing password missing at $passwordFile" }
    Invoke-Checked $java @('-jar',"$BuildTools\lib\apksigner.jar",'sign','--ks',$keystore,
        '--ks-pass',"file:$passwordFile",'--v4-signing-enabled','false','--out',"$build\signed.apk","$build\aligned.apk")
    Invoke-Checked $java @('-jar',"$BuildTools\lib\apksigner.jar",'verify','--verbose',"$build\signed.apk")
    Invoke-Checked "$BuildTools\zipalign.exe" @('-c','4',"$build\signed.apk")
    Copy-Item -LiteralPath "$build\signed.apk" -Destination $apk -Force
    Write-Output $apk
} finally {
    $tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd('\')
    if ((Test-Path -LiteralPath $build) -and ([System.IO.Path]::GetDirectoryName([System.IO.Path]::GetFullPath($build)) -eq $tempRoot) -and
            ([System.IO.Path]::GetFileName($build) -match '^sela-android-[a-f0-9]{32}$')) {
        Remove-Item -LiteralPath $build -Recurse -Force
    }
}
