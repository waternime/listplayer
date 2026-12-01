param([switch]$KeepUnpacked, [switch]$SkipArchive)

$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot
$appVersion = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
$bundleName = 'ListPlayer'
$archiveName = 'ListPlayer-Windows-x64.zip'
$version = '45.5.0'
$digest = '20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd'
$runtimeName = "electron-v$version-win32-x64.zip"
$cache = Join-Path $env:LOCALAPPDATA 'ListPlayer-build'
$runtime = Join-Path $cache $runtimeName
$editor = Join-Path $cache 'rcedit-v2.0.0-x64.exe'
$dist = Join-Path $project 'dist'
$web = Join-Path $project 'web'
if (!(Test-Path -LiteralPath (Join-Path $web 'index.html'))) { throw "Missing shared player in $web" }
if ($SkipArchive -and !$KeepUnpacked) { throw 'Use -KeepUnpacked with -SkipArchive.' }
[void][IO.Directory]::CreateDirectory($cache)
[void][IO.Directory]::CreateDirectory($dist)

function Get-BuildTool($File, $Hash, $Source) {
    if ((Test-Path -LiteralPath $File) -and (Get-FileHash -LiteralPath $File).Hash -eq $Hash) { return }
    $download = "$File.$([guid]::NewGuid()).part"
    try {
        curl.exe --fail --location --retry 3 --silent --show-error $Source --output $download
        if ($LASTEXITCODE -ne 0) { throw "Failed to download $Source" }
        if ((Get-FileHash -LiteralPath $download).Hash -ne $Hash) { throw "Checksum mismatch for $File" }
        Move-Item -LiteralPath $download -Destination $File -Force
    } finally {
        if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download }
    }
}
Get-BuildTool $runtime $digest "https://github.com/electron/electron/releases/download/v$version/$runtimeName"
Get-BuildTool $editor '3e7801db1a5edbec91b49a24a094aad776cb4515488ea5a4ca2289c400eade2a' 'https://github.com/electron/rcedit/releases/download/v2.0.0/rcedit-x64.exe'

$staging = Join-Path $cache ('stage-' + [guid]::NewGuid())
$bundle = Join-Path $staging $bundleName
$resources = Join-Path $bundle 'resources'
$target = Join-Path $resources 'app'
[void][IO.Directory]::CreateDirectory($bundle)
try {
    tar.exe -xf $runtime -C $bundle
    if ($LASTEXITCODE -ne 0) { throw 'Failed to extract Electron.' }
    Rename-Item -LiteralPath (Join-Path $bundle 'electron.exe') -NewName 'ListPlayer.exe'
    & $editor (Join-Path $bundle 'ListPlayer.exe') --set-icon (Join-Path $PSScriptRoot 'listplayer.ico') --set-version-string ProductName ListPlayer --set-version-string FileDescription 'ListPlayer - Pemutar lokal' --set-version-string OriginalFilename ListPlayer.exe --set-version-string InternalName ListPlayer --set-version-string CompanyName ListPlayer --set-product-version $appVersion --set-file-version $appVersion
    if ($LASTEXITCODE -ne 0) { throw 'Failed to set Windows application icon and metadata.' }
    Remove-Item -LiteralPath (Join-Path $resources 'default_app.asar')
    [void][IO.Directory]::CreateDirectory($target)
    foreach ($notice in @('LICENSE','THIRD_PARTY_NOTICES.md')) {
        Copy-Item -LiteralPath (Join-Path $project $notice) -Destination $target
    }
    foreach ($file in @('main.cjs','library.cjs','preload.cjs','lyrics.cjs','portable-data.cjs','codec-fallback.cjs','package.json','listplayer.ico')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $target
    }
    # A fresh distribution contains only shipped player assets, never a personal library or Data folder.
    $targetWeb = Join-Path $target 'web'
    $targetAssets = Join-Path $targetWeb 'assets'
    [void][IO.Directory]::CreateDirectory($targetAssets)
    foreach ($file in @('index.html','styles.css','host.js','app.js','lyrics.js','thumbnails.js')) {
        Copy-Item -LiteralPath (Join-Path $web $file) -Destination $targetWeb
    }
    foreach ($file in @('listplayer.webp','anime-cover.webp','cover.webp','sela.svg','dm-sans.ttf','DM-Sans-LICENSE.txt')) {
        Copy-Item -LiteralPath (Join-Path (Join-Path $web 'assets') $file) -Destination $targetAssets
    }
    if (!$SkipArchive) {
        $archive = Join-Path $staging $archiveName
        tar.exe -a -cf $archive -C $staging $bundleName
        if ($LASTEXITCODE -ne 0) { throw 'Failed to create Windows archive.' }
        $output = Join-Path $dist $archiveName
        Move-Item -LiteralPath $archive -Destination $output -Force
        Write-Output $output
    }
    if ($KeepUnpacked) { Write-Output (Join-Path $bundle 'ListPlayer.exe') }
} finally {
    if (!$KeepUnpacked) {
        $resolved = (Resolve-Path -LiteralPath $staging).Path
        if ((Split-Path $resolved) -ne (Resolve-Path -LiteralPath $cache).Path -or
            (Split-Path $resolved -Leaf) -notmatch '^stage-[0-9a-f-]{36}$') { throw 'Unexpected staging path.' }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
