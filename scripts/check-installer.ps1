# Run on a clean Windows account. Verifies the actual installer and uninstaller.
# Never replace an existing installation, Start menu entry or desktop shortcut.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$setup = (Resolve-Path -LiteralPath (Join-Path $root 'dist\PhotoGlass-Setup.exe')).Path
$stage = (Resolve-Path -LiteralPath (Join-Path $root 'dist\windows')).Path
$programs = Join-Path ([Environment]::GetFolderPath('Programs')) 'Madlen Photo.lnk'
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Madlen Photo.lnk'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Auskraft.PhotoGlass'
$default = Join-Path $env:LOCALAPPDATA 'Programs\Auskraft\PhotoGlass'
foreach ($location in $key, $programs, $desktop, $default) {
    if (Test-Path -LiteralPath $location) { throw 'An existing PhotoGlass installation or shortcut was found. Use a clean test account.' }
}
$cache = Join-Path $root '.build'
New-Item -ItemType Directory -Path $cache -Force | Out-Null
$cache = (Resolve-Path -LiteralPath $cache).Path
$folder = Join-Path $cache ('Setup test ' + [guid]::NewGuid().ToString('N'))
if ((Test-Path -LiteralPath $folder) -or (Split-Path -Parent $folder) -ne $cache) { throw 'Unsafe test folder' }
$exitFile = Join-Path $folder 'Uninstall.exe'
$sentinel = Join-Path $folder 'keep-me.png'
$photo = Join-Path $root 'dist\icon.png'

function Invoke-PhotoGlassSetup {
    param([string]$Path, [string]$Arguments)
    $process = Start-Process -FilePath $Path -ArgumentList $Arguments -WindowStyle Hidden -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Installer returned $($process.ExitCode)" }
}

try {
    Invoke-PhotoGlassSetup $setup "/S /D=$folder"
    $entry = Get-ItemProperty -LiteralPath $key
    if ($entry.InstallLocation -ne $folder -or $entry.DisplayName -ne 'Madlen Photo' -or
        $entry.UninstallString -ne ('"' + $exitFile + '"') -or $entry.Publisher -ne 'Auskraft') {
        throw 'Unexpected Windows installation record'
    }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($programs)
    if ($shortcut.TargetPath -ne (Join-Path $folder 'PhotoGlass.exe') -or (Test-Path -LiteralPath $desktop)) {
        throw 'Unexpected shortcut configuration'
    }
    $count = 0
    foreach ($file in Get-ChildItem -LiteralPath $stage -Recurse -File) {
        $relative = $file.FullName.Substring($stage.Length+1)
        $copy = Join-Path $folder $relative
        if ((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash) {
            throw "Installed copy differs from build: $relative"
        }
        $count++
    }
    if ($count -lt 7) { throw 'Missing build outputs' }
    Write-Output "Installed $count package files, verified bytes, registry and Start menu target."
    Copy-Item -LiteralPath $photo -Destination $sentinel
} finally {
    if ((Test-Path -LiteralPath $exitFile) -and (Test-Path -LiteralPath $key) -and
        (Get-ItemProperty -LiteralPath $key).InstallLocation -eq $folder) {
        Invoke-PhotoGlassSetup $exitFile '/S'
    }
}
foreach ($location in $programs, $desktop, $key, $exitFile, (Join-Path $folder 'PhotoGlass.exe')) {
    if (Test-Path -LiteralPath $location) { throw "Installation leftover: $location" }
}
if ((Get-FileHash -LiteralPath $sentinel).Hash -ne (Get-FileHash -LiteralPath $photo).Hash) {
    throw 'Uninstall did not preserve the test photo'
}
if ((Get-ChildItem -LiteralPath $folder -Force | Measure-Object).Count -ne 1) {
    throw 'Unexpected leftover in test directory'
}
Remove-Item -LiteralPath $sentinel
[IO.Directory]::Delete($folder, $false)
Write-Output 'Uninstalled, test photo was preserved. No shortcut or registration left behind.'
