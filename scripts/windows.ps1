[CmdletBinding()]
param(
    [switch]$Test,
    [switch]$SkipInstaller
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repo = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repo
$cache = Join-Path $repo '.build'
$dist = Join-Path $repo 'dist'
$stage = Join-Path $dist 'windows'
$runtime = Join-Path $stage 'runtime'
New-Item -Path $cache, $dist, $stage, $runtime -ItemType Directory -Force | Out-Null
Add-Type -AssemblyName 'System.IO.Compression.FileSystem'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-PhotoGlassBuildPackage {
    param([string]$Name, [string]$Version, [string]$Sha256)
    $base = "$Name.$Version"
    $archive = Join-Path $cache "$base.zip"
    $dir = Join-Path $cache $base
    $local = Join-Path $HOME ".nuget\packages\$Name\$Version\$base.nupkg"
    if (-not (Test-Path -LiteralPath $archive)) {
        if (Test-Path -LiteralPath $local) {
            Copy-Item -LiteralPath $local -Destination $archive
        } else {
            $url = "https://api.nuget.org/v3-flatcontainer/$Name/$Version/$base.nupkg"
            Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile "$archive.partial" -TimeoutSec 120
            Move-Item -LiteralPath "$archive.partial" -Destination $archive
        }
    }
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Sha256) {
        throw "Unexpected checksum for $base"
    }
    if (-not (Test-Path -LiteralPath $dir)) {
        [IO.Compression.ZipFile]::ExtractToDirectory($archive, $dir)
    }
    return $dir
}

& node 'scripts/build.cjs'
if ($LASTEXITCODE -ne 0) { throw 'UI build failed' }
$version = (Get-Content -LiteralPath 'package.json' -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a numeric release version' }
$versionCode = '[assembly: System.Reflection.AssemblyVersion("' + $version + '.0")]' +
    '[assembly: System.Reflection.AssemblyFileVersion("' + $version + '.0")]'
[IO.File]::WriteAllText("$cache\Version.cs", $versionCode)
$manifest = Get-Content -LiteralPath "$repo\windows\PhotoGlass.manifest" -Raw -Encoding UTF8
[IO.File]::WriteAllText("$cache\PhotoGlass.manifest", $manifest.Replace('@VERSION@', "$version.0"))
$sdk = Get-PhotoGlassBuildPackage 'microsoft.web.webview2' '1.0.4443.33' 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
foreach ($arch in 'x64','arm64','x86') {
    New-Item -ItemType Directory -Force -Path "$runtime\$arch" | Out-Null
    Copy-Item -LiteralPath "$sdk\runtimes\win-$arch\native\WebView2Loader.dll" -Destination "$runtime\$arch" -Force
}
foreach ($assembly in 'Core','WinForms') {
    Copy-Item -LiteralPath "$sdk\lib\net462\Microsoft.Web.WebView2.$assembly.dll" -Destination $runtime -Force
}
Copy-Item -LiteralPath 'windows\PhotoGlass.exe.config' -Destination $stage -Force
$compiler = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path -LiteralPath $compiler)) { $compiler = "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe" }
$flags = @('/nologo', '/utf8output', '/codepage:65001', '/langversion:5', '/target:winexe', '/platform:anycpu',
    '/optimize+', '/nowarn:1701,1702',
    "/win32icon:$dist\PhotoGlass.ico", "/win32manifest:$cache\PhotoGlass.manifest",
    "/resource:$dist\PhotoGlass.html,PhotoGlass.html", "/resource:$repo\src\PromtGPT.md,PromtGPT.md",
    '/reference:System.dll', '/reference:System.Core.dll', '/reference:System.Drawing.dll',
    '/reference:System.Web.Extensions.dll', '/reference:System.Windows.Forms.dll',
    '/reference:System.Numerics.dll', '/reference:System.Numerics.Vectors.dll', '/reference:System.Runtime.dll',
    '/reference:System.Runtime.WindowsRuntime.dll', '/reference:System.Runtime.InteropServices.WindowsRuntime.dll',
    "/reference:$env:WINDIR\System32\WinMetadata\Windows.Foundation.winmd",
    "/reference:$env:WINDIR\System32\WinMetadata\Windows.UI.winmd",
    "/reference:$env:WINDIR\System32\WinMetadata\Windows.Graphics.winmd",
    "/reference:$env:WINDIR\System32\WinMetadata\Windows.System.winmd",
    "/reference:$runtime\Microsoft.Web.WebView2.Core.dll", "/reference:$runtime\Microsoft.Web.WebView2.WinForms.dll")
$sources = @("$cache\Version.cs",'windows\Program.cs','windows\MainWindow.cs','windows\WindowFrame.cs',
    'windows\GlassLayer.cs','windows\BackdropBlur.cs','windows\FolderPicker.cs','windows\ExportSession.cs')
& $compiler @flags "/out:$stage\PhotoGlass.exe" @sources
if ($LASTEXITCODE -ne 0) { throw 'Windows compilation failed' }

if ($Test) {
    $testStage = Join-Path $cache 'smoke'
    New-Item -Path $testStage -Force -ItemType Directory | Out-Null
    Copy-Item -LiteralPath $runtime -Destination "$testStage" -Recurse -Force
    Copy-Item -LiteralPath 'windows\PhotoGlass.exe.config' -Destination $testStage -Force
    & $compiler @flags '/define:HOST_TEST' "/out:$testStage\PhotoGlass.exe" @sources 'tests\Smoke.cs'
    if ($LASTEXITCODE -ne 0) { throw 'Smoke compilation failed' }
    $testProcess = Start-Process -FilePath "$testStage\PhotoGlass.exe" -WorkingDirectory $testStage -WindowStyle Hidden -PassThru
    if (-not $testProcess.WaitForExit(90000)) {
        Stop-Process -Id $testProcess.Id -Force -ErrorAction SilentlyContinue
        throw 'Windows smoke test timed out'
    }
    if (Test-Path -LiteralPath "$testStage\checks\smoke.log") { Get-Content -LiteralPath "$testStage\checks\smoke.log" -Encoding UTF8 }
    if ($testProcess.ExitCode -ne 0 -or -not (Test-Path -LiteralPath "$testStage\checks\passed.txt")) {
        throw "Windows checks failed with exit code $($testProcess.ExitCode)"
    }
}

if (-not $SkipInstaller) {
    $nsis = Get-PhotoGlassBuildPackage 'nsis-tool' '3.13.0' '11B9880836E6D25389A63D2D3F547FD8638C094E5BED4B7AE436E252F8511E3C'
    & "$nsis\tools\makensis.exe" '/V2' '/INPUTCHARSET' 'UTF8' "/DAPPVERSION=$version" 'windows\setup.nsi'
    if ($LASTEXITCODE -ne 0) { throw 'Installer build failed' }
    $sums = foreach ($item in 'PhotoGlass-Setup.exe','PhotoGlass.html') {
        $digest = Get-FileHash -LiteralPath "$dist\$item" -Algorithm SHA256
        $digest.Hash.ToLowerInvariant() + '  ' + $item
    }
    [IO.File]::WriteAllLines("$dist\SHA256SUMS.txt", $sums, [Text.Encoding]::ASCII)
    $sums
}
