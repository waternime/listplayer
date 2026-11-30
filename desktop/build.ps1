param([switch]$KeepUnpacked, [switch]$SkipArchive)

$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot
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
$bundle = Join-Path $staging 'Waternime'
$resources = Join-Path $bundle 'resources'
$target = Join-Path $resources 'app'
[void][IO.Directory]::CreateDirectory($bundle)
try {
    tar.exe -xf $runtime -C $bundle
    if ($LASTEXITCODE -ne 0) { throw 'Failed to extract Electron.' }
    Rename-Item -LiteralPath (Join-Path $bundle 'electron.exe') -NewName 'Waternime.exe'
    & $editor (Join-Path $bundle 'Waternime.exe') --set-icon (Join-Path $PSScriptRoot 'waternime.ico') --set-version-string ProductName Waternime --set-version-string FileDescription 'Waternime - Pemutar lokal' --set-version-string OriginalFilename Waternime.exe --set-version-string InternalName Waternime --set-version-string CompanyName Waternime --set-product-version 1.1.0 --set-file-version 1.1.0
    if ($LASTEXITCODE -ne 0) { throw 'Failed to set Windows application icon and metadata.' }
    Remove-Item -LiteralPath (Join-Path $resources 'default_app.asar')
    [void][IO.Directory]::CreateDirectory($target)
    foreach ($file in @('main.cjs','library.cjs','preload.cjs','package.json','waternime.ico')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $target
    }
    Copy-Item -LiteralPath $web -Destination (Join-Path $target 'web') -Recurse
    if (!$SkipArchive) {
        $archive = Join-Path $staging 'Waternime-Windows-x64.zip'
        tar.exe -a -cf $archive -C $staging Waternime
        if ($LASTEXITCODE -ne 0) { throw 'Failed to create Windows archive.' }
        $output = Join-Path $dist 'Waternime-Windows-x64.zip'
        Move-Item -LiteralPath $archive -Destination $output -Force
        Write-Output $output
    }
    if ($KeepUnpacked) { Write-Output (Join-Path $bundle 'Waternime.exe') }
} finally {
    if (!$KeepUnpacked) {
        $resolved = (Resolve-Path -LiteralPath $staging).Path
        if ((Split-Path $resolved) -ne (Resolve-Path -LiteralPath $cache).Path -or
            (Split-Path $resolved -Leaf) -notmatch '^stage-[0-9a-f-]{36}$') { throw 'Unexpected staging path.' }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
