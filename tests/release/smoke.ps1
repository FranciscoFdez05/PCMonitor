<#
.SYNOPSIS
    Tries the final files: the portable program, and installing, updating and removing the service.
    It replaces any installed PCMonitor, so it only runs in the disposable machine of GitHub Actions.
#>
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Esta prueba sustituye la instalacion de PCMonitor. Solo se ejecuta en GitHub Actions.' }

$rootDirectory = Split-Path (Split-Path $PSScriptRoot)
$releaseDirectory = "$rootDirectory\artifacts\release"
$packageDirectory = "$rootDirectory\artifacts\package"
$programDirectory = "$env:ProgramFiles\PCMonitor"
$dataDirectory = "$env:ProgramData\PCMonitor"
$workDirectory = New-Item -ItemType Directory -Path "$env:RUNNER_TEMP\smoke-$(Get-Random)"
$setup = Get-Item "$releaseDirectory\PCMonitor-*-win-x64-setup.exe"
$portable = Get-Item "$releaseDirectory\PCMonitor-*-win-x64-portable.exe"
$version = [regex]::Match($setup.Name, '\d\.\d\.\d').Value
$tokenPattern = '(?:[0-9A-Z]{4}-){5}[0-9A-Z]{4}'

function Assert-That($condition, [string]$message) {
    if (-not $condition) { throw "FALLO: $message" }
    Write-Host "OK: $message"
}

function Test-Reading([string]$token, [int]$port) {
    $address = "http://localhost:$port"
    $cookies = "$workDirectory\cookies.txt"
    Set-Content "$workDirectory\login.json" (ConvertTo-Json @{ token = $token }) -Encoding ascii
    $status = curl.exe -s -o NUL -w '%{http_code}' -c $cookies -H "Origin: $address" -H 'Content-Type: application/json' `
        --data-binary "@$workDirectory\login.json" "$address/api/login"
    Assert-That ($status -eq '200') "se entra con el token en el puerto $port"
    # The first reading opens every device.
    $stream = (curl.exe -s -N --max-time 25 -b $cookies "$address/api/stream") -join "`n"
    Assert-That ($stream -match 'event: ?layout' -and $stream -match 'event: ?tick') 'llegan las lecturas de los sensores'
    Assert-That ($stream -match [regex]::Escape("`"$version`"")) "la web muestra la version $version"
}

function Get-FirewallRule([string]$name) { Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue }

function Get-InstalledEntry {
    Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object DisplayName -eq 'PCMonitor'
}

function Invoke-Setup([string]$path, [string[]]$options) {
    $log = "$workDirectory\setup.log"
    $process = Start-Process $path -ArgumentList (@('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=`"$log`"") + $options) -PassThru -Wait
    if ($process.ExitCode -ne 0) { Get-Content $log -Tail 60 | Write-Host }
    Assert-That ($process.ExitCode -eq 0) "termina bien $(Split-Path $path -Leaf)"
}

function Uninstall-Monitor {
    Start-Process "$programDirectory\unins000.exe" -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait
    for ($attempt = 0; $attempt -lt 40 -and (Test-Path $programDirectory); $attempt++) { Start-Sleep -Milliseconds 500 }
    Assert-That (-not (Test-Path $programDirectory)) 'el desinstalador borra los programas'
    Assert-That (-not (Get-Service PCMonitor -ErrorAction SilentlyContinue)) 'el desinstalador quita el servicio'
    Assert-That (-not (Get-FirewallRule 'PCMonitor')) 'el desinstalador quita la regla del firewall'
    Assert-That (-not (Get-InstalledEntry)) 'el desinstalador quita la entrada de Windows'
}

Write-Host '== Metadatos'
foreach ($file in $setup, $portable, (Get-Item "$packageDirectory\*.exe")) {
    foreach ($item in $file) {
        $details = $item.VersionInfo
        Assert-That ($details.ProductName.Trim() -eq 'PCMonitor' -and $details.CompanyName.Trim() -eq 'FranciscoFdez05' -and
            $details.ProductVersion.Trim() -like "$version*" -and $details.LegalCopyright.Trim() -eq "$([char]0xA9) 2026 FranciscoFdez05") "metadatos de $($item.Name)"
    }
}

Write-Host '== Portable'
$output = "$workDirectory\portable.txt"
$process = Start-Process $portable.FullName -ArgumentList '--simulate-power' -RedirectStandardOutput $output -PassThru
for ($attempt = 0; $attempt -lt 60 -and -not ((Get-Content $output -Raw) -match 'Ci.rrala|Ci..rrala'); $attempt++) { Start-Sleep -Milliseconds 500 }
$text = Get-Content $output -Raw
Assert-That ($text -match $tokenPattern) 'el portable crea un token la primera vez'
Test-Reading $Matches[0] 47800
Assert-That (Get-FirewallRule 'PCMonitor Portable') 'el portable abre el firewall'
$access = (Get-Acl "$env:ProgramData\PCMonitorPortable").Access
Assert-That (@($access).Count -eq 2 -and @($access | Where-Object IsInherited).Count -eq 0) 'la carpeta del portable solo es de administradores y sistema'
# Ctrl+C from another process, because this one must not receive it.
$sender = "$workDirectory\send.ps1"
Set-Content $sender @'
param([int]$id)
$api = Add-Type -PassThru -Name Api -Namespace Console -MemberDefinition @"
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(int id);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(System.IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(int code, int group);
"@
[void]$api::FreeConsole(); [void]$api::AttachConsole($id); [void]$api::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
[void]$api::GenerateConsoleCtrlEvent(0, 0)
Start-Sleep 1
'@
Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $sender, '-id', $process.Id -Wait
Assert-That ($process.WaitForExit(10000)) 'el portable se cierra'
Assert-That (-not (Get-FirewallRule 'PCMonitor Portable')) 'al cerrarse quita su regla del firewall'

Write-Host '== Paso de la instalacion con script al instalador'
Copy-Item $packageDirectory "$workDirectory\package" -Recurse
$text = (powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$workDirectory\package\install.ps1" -port 47900 -httpsPort 47543 -networks '10.0.0.0/8,192.168.1.0/24' -skipPawnIo) -join "`n"
Assert-That ($text -match $tokenPattern) 'install.ps1 crea un token'
$token = $Matches[0]
$settings = { (Get-FileHash "$dataDirectory\config.json", "$dataDirectory\networks.json").Hash -join ' ' }
$before = & $settings

$compiler = @((Get-Command ISCC.exe -ErrorAction SilentlyContinue).Source, "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") | Where-Object { $_ } | Select-Object -First 1
& $compiler /Qp /DAppVersion=0.9.9 "/O$workDirectory" "$rootDirectory\installer\PCMonitor.iss"
Invoke-Setup "$workDirectory\PCMonitor-0.9.9-win-x64-setup.exe" '/TASKS='
Assert-That ((Get-InstalledEntry).DisplayVersion -eq '0.9.9') 'queda instalada la version anterior de prueba'

Write-Host '== Actualizacion'
Invoke-Setup $setup.FullName '/TASKS=desktopicon'
Assert-That (@(Get-InstalledEntry).Count -eq 1 -and (Get-InstalledEntry).DisplayVersion -eq $version) 'solo queda la version nueva'
Assert-That ((& $settings) -eq $before) 'se conservan el token, los puertos y las redes'
Test-Reading $token 47900
Assert-That ((Get-Content "$programDirectory\PCMonitor.url" -Raw) -match 'localhost:47900/') 'el acceso directo sigue el puerto'
Assert-That (Test-Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs\PCMonitor.lnk") 'hay acceso en el menu Inicio'
Assert-That (Test-Path "$env:PUBLIC\Desktop\PCMonitor.lnk") 'hay icono de escritorio al pedirlo'
$text = (powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$programDirectory\install.ps1" -newToken -port 47900 -httpsPort 47543 -skipPawnIo) -join "`n"
Assert-That ($text -match $tokenPattern -and $Matches[0] -ne $token) 'se puede cambiar el token de lo instalado'
Test-Reading $Matches[0] 47900
Uninstall-Monitor
Assert-That (Test-Path "$dataDirectory\config.json") 'el desinstalador conserva los datos'

Write-Host '== Instalacion limpia, con el driver'
Remove-Item $dataDirectory -Recurse -Force
Invoke-Setup $setup.FullName @()
Assert-That ((Get-Service PCMonitor).Status -eq 'Running') 'el servicio funciona'
Assert-That (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO') 'se instala el driver PawnIO'
Assert-That (-not (Test-Path "$env:PUBLIC\Desktop\PCMonitor.lnk")) 'no hay icono de escritorio sin pedirlo'
Uninstall-Monitor
Write-Host 'Todas las pruebas han pasado.' -ForegroundColor Green
# Any failure has already stopped the script. Without this, the step would end with the code of
# curl, which reports a timeout when it leaves the live stream.
exit 0
