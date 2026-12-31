<#
.SYNOPSIS
    Builds the installer, the portable program and SHA256SUMS in artifacts/release.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$rootDirectory = Split-Path $PSScriptRoot
$manifestPath = Join-Path $rootDirectory 'src\PCMonitor\Cargo.toml'
$sensorsPath = Join-Path $rootDirectory 'src\PCMonitor.Sensors\PCMonitor.Sensors.csproj'
$version = [regex]::Match((Get-Content $manifestPath -Raw), '(?m)^version = "([^"]+)"').Groups[1].Value
if ($version -notmatch '^\d\.\d\.\d$') { throw "La version '$version' no cumple X.Y.Z con numeros del 0 al 9." }

$innoCompiler = @(
    (Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source
    "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $innoCompiler) { throw 'Falta Inno Setup 6: https://jrsoftware.org/isdl.php' }

$packageDirectory = Join-Path $rootDirectory 'artifacts\package'
$releaseDirectory = Join-Path $rootDirectory 'artifacts\release'
foreach ($directory in $packageDirectory, $releaseDirectory) {
    if (Test-Path $directory) { Remove-Item -Path $directory -Recurse -Force }
}
New-Item -ItemType Directory -Path $releaseDirectory | Out-Null

# The sensor reader takes its version from the service, so both always match.
dotnet publish $sensorsPath --configuration Release --output $packageDirectory --nologo --verbosity quiet "-p:Version=$version"
if ($LASTEXITCODE -ne 0) { throw 'La compilacion del lector de sensores ha fallado.' }

# From the root folder, where .cargo\config.toml is.
$targetDirectory = Join-Path $rootDirectory 'src\PCMonitor\target'
Push-Location $rootDirectory
try {
    cargo build --release --locked --quiet --manifest-path $manifestPath --target-dir $targetDirectory
    if ($LASTEXITCODE -ne 0) { throw 'La compilacion del servicio ha fallado.' }

    # The portable program carries the sensor reader inside.
    $env:PCMONITOR_SENSORS = Join-Path $packageDirectory 'PCMonitor.Sensors.exe'
    cargo build --release --locked --quiet --features portable --manifest-path $manifestPath --target-dir "$targetDirectory\portable"
    if ($LASTEXITCODE -ne 0) { throw 'La compilacion del programa portable ha fallado.' }
}
finally {
    Remove-Item Env:\PCMONITOR_SENSORS -ErrorAction SilentlyContinue
    Pop-Location
}
Copy-Item -Path "$targetDirectory\release\PCMonitor.exe" -Destination $packageDirectory
Copy-Item -Path "$targetDirectory\portable\release\PCMonitor.exe" -Destination "$releaseDirectory\PCMonitor-$version-win-x64-portable.exe"

Copy-Item -Path "$PSScriptRoot\install.ps1", "$PSScriptRoot\uninstall.ps1" -Destination $packageDirectory
Copy-Item -Path "$rootDirectory\LICENSE" -Destination "$packageDirectory\LICENSE.txt"
$notices = "$rootDirectory\THIRD-PARTY-NOTICES.md", "$PSScriptRoot\THIRD-PARTY-LICENSES.txt" | ForEach-Object { [IO.File]::ReadAllText($_) }
[IO.File]::WriteAllText("$packageDirectory\THIRD-PARTY-NOTICES.txt", ($notices -join "`n"))

& $innoCompiler /Qp "/DAppVersion=$version" "$PSScriptRoot\PCMonitor.iss"
if ($LASTEXITCODE -ne 0) { throw 'La creacion del instalador ha fallado.' }

$sums = Get-ChildItem $releaseDirectory -Filter *.exe | Sort-Object Name | ForEach-Object {
    "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower())  $($_.Name)`n"
}
[IO.File]::WriteAllText("$releaseDirectory\SHA256SUMS", -join $sums)
Get-ChildItem $releaseDirectory | ForEach-Object { Write-Host $_.FullName }
