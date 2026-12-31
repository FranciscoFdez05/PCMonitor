<#
.SYNOPSIS
    Installs or updates PCMonitor as a Windows service.
.PARAMETER port
    HTTP port.
.PARAMETER httpsPort
    HTTPS port.
.PARAMETER networks
    Private networks allowed to connect, separated by commas. For example "192.168.1.0/24,172.16.1.0/24".
    Without it, the current ones are kept, or the network of this PC is used the first time.
.PARAMETER newToken
    Replaces the access token. Every signed-in device is signed out.
.PARAMETER skipPawnIo
    Does not install the PawnIO driver. CPU temperature and motherboard sensors will be missing.
.PARAMETER fromSetup
    Used by the installer: a driver that cannot be installed does not stop the rest.
#>
[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)]
    [int]$port = 47800,
    [ValidateRange(1024, 65535)]
    [int]$httpsPort = 47443,
    [ValidatePattern('^[0-9./,]*$')]
    [string]$networks,
    [switch]$newToken,
    [switch]$skipPawnIo,
    [switch]$fromSetup
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$serviceName = 'PCMonitor'
$programDirectory = Join-Path $env:ProgramFiles 'PCMonitor'
$dataDirectory = Join-Path $env:ProgramData 'PCMonitor'
$installedExe = Join-Path $programDirectory 'PCMonitor.exe'
$sourceFiles = 'PCMonitor.exe', 'PCMonitor.Sensors.exe' | ForEach-Object { Join-Path $PSScriptRoot $_ }
$eventSourceKey = "HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\$serviceName"
$pawnIoVersion = [version]'2.2.0'
$pawnIoUrl = 'https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe'
$pawnIoHash = '1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032'
$administratorsSid = 'S-1-5-32-544'
$systemSid = 'S-1-5-18'

function Test-Administrator {
    $principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-PawnIoVersion {
    foreach ($keyPath in 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\PawnIO') {
        $entry = Get-ItemProperty -Path $keyPath -ErrorAction SilentlyContinue
        if ($entry) { return [version]$entry.DisplayVersion }
    }
    return $null
}

function Install-PawnIo {
    $currentVersion = Get-PawnIoVersion
    if ($currentVersion -and $currentVersion -ge $pawnIoVersion) {
        Write-Host "PawnIO $currentVersion ya esta instalado."
        return
    }

    Write-Host "Instalando el driver PawnIO $pawnIoVersion..."
    # Inside the protected folder nobody else can swap the file between the check and the launch.
    $setupPath = Join-Path $programDirectory 'PawnIO_setup.exe'
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        Invoke-WebRequest -Uri $pawnIoUrl -OutFile $setupPath -UseBasicParsing
        if ((Get-FileHash -Path $setupPath -Algorithm SHA256).Hash -ne $pawnIoHash) {
            throw 'El instalador de PawnIO descargado no coincide con el esperado. No se ha ejecutado.'
        }
        if ((Get-AuthenticodeSignature -FilePath $setupPath).Status -ne 'Valid') {
            throw 'La firma del instalador de PawnIO no es valida. No se ha ejecutado.'
        }
        $setupProcess = Start-Process -FilePath $setupPath -ArgumentList '-install', '-silent' -Wait -PassThru
        if ($setupProcess.ExitCode -eq 3010) {
            Write-Warning 'PawnIO pide reiniciar el PC para terminar de instalarse.'
        }
        elseif ($setupProcess.ExitCode -ne 0) {
            throw "La instalacion de PawnIO fallo con el codigo $($setupProcess.ExitCode)."
        }
    }
    finally {
        Remove-Item -Path $setupPath -Force -ErrorAction SilentlyContinue
    }
}

function Protect-DataDirectory {
    if (Test-Path $dataDirectory) {
        # Any user can create folders in ProgramData. One prepared by somebody else is not trusted.
        $ownerSid = (Get-Acl $dataDirectory).GetOwner([Security.Principal.SecurityIdentifier]).Value
        if ($ownerSid -notin $administratorsSid, $systemSid) {
            throw "La carpeta $dataDirectory ya existe y no pertenece a los administradores. Revisala y borrala antes de instalar."
        }
    }
    else {
        New-Item -ItemType Directory -Path $dataDirectory | Out-Null
    }

    $security = New-Object Security.AccessControl.DirectorySecurity
    $security.SetAccessRuleProtection($true, $false)
    $security.SetOwner([Security.Principal.SecurityIdentifier]$administratorsSid)
    foreach ($sid in $administratorsSid, $systemSid) {
        $security.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule(
            [Security.Principal.SecurityIdentifier]$sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')))
    }
    Set-Acl -Path $dataDirectory -AclObject $security
}

function Stop-InstalledService {
    $service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
    if ($service -and $service.Status -ne 'Stopped') {
        Stop-Service -Name $serviceName -Force
        $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    }
}

function Register-MonitorService {
    if (-not (Get-Service -Name $serviceName -ErrorAction SilentlyContinue)) {
        New-Service -Name $serviceName -BinaryPathName "`"$installedExe`"" -DisplayName 'PCMonitor' `
            -Description 'Muestra el estado del PC en una web privada.' -StartupType Automatic | Out-Null
    }
    & "$env:SystemRoot\System32\sc.exe" failure $serviceName reset= 86400 actions= restart/5000/restart/30000/restart/60000 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo configurar el reinicio automatico del servicio.' }
    # This Windows file shows the text of an event as it is, without a message library of our own.
    New-Item -Path $eventSourceKey -Force | Out-Null
    New-ItemProperty -Path $eventSourceKey -Name EventMessageFile -PropertyType ExpandString -Value '%SystemRoot%\System32\EventCreate.exe' | Out-Null
    New-ItemProperty -Path $eventSourceKey -Name TypesSupported -PropertyType DWord -Value 7 | Out-Null
}

function Test-WebServer([int]$serverPort) {
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            $response = Invoke-WebRequest -Uri "http://127.0.0.1:$serverPort/" -UseBasicParsing -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return $true }
        }
        catch { Start-Sleep -Milliseconds 500 }
    }
    return $false
}

function Show-Addresses($config) {
    $addresses = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { $_.IPv4Address.IPAddress }
    foreach ($address in $addresses) {
        Write-Host "    http://${address}:$($config.port)/"
        if ($config.httpsEnabled -eq $false) { continue }
        Write-Host "    https://${address}:$($config.httpsPort)/  (necesita el certificado en el iPhone)"
    }
}

if (-not (Test-Administrator)) {
    $arguments = @('-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-port', $port, '-httpsPort', $httpsPort)
    if ($networks) { $arguments += '-networks', $networks }
    if ($newToken) { $arguments += '-newToken' }
    if ($skipPawnIo) { $arguments += '-skipPawnIo' }
    Start-Process -FilePath "$PSHOME\powershell.exe" -Verb RunAs -ArgumentList $arguments
    return
}

if ($sourceFiles | Where-Object { -not (Test-Path $_) }) {
    throw 'Falta PCMonitor.exe o PCMonitor.Sensors.exe junto a este script. Compila el paquete con build.ps1 o usa el instalador de la release.'
}

Stop-InstalledService
New-Item -ItemType Directory -Path $programDirectory -Force | Out-Null
if (-not $skipPawnIo) {
    try { Install-PawnIo }
    catch {
        if (-not $fromSetup) { throw }
        Write-Host "AVISO: no se ha instalado el driver PawnIO. $($_.Exception.Message)"
        Write-Host 'Faltaran la temperatura de la CPU y los sensores de la placa. Ejecuta de nuevo el instalador para repetirlo.'
    }
}
# Run from the installed folder, for example to change the token, there is nothing to copy.
if ($PSScriptRoot -ne $programDirectory) { Copy-Item -Path $sourceFiles -Destination $programDirectory -Force }
Protect-DataDirectory

$token = $null
$configPath = Join-Path $dataDirectory 'config.json'
if ($newToken -or -not (Test-Path $configPath)) {
    $token = & $installedExe --new-token --data $dataDirectory --port $port --https-port $httpsPort
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo crear el token de acceso.' }
}
elseif ($PSBoundParameters.ContainsKey('port') -and (Get-Content $configPath -Raw | ConvertFrom-Json).port -ne $port) {
    throw 'Para cambiar el puerto de una instalacion existente anade -newToken.'
}
$activeConfig = Get-Content $configPath -Raw | ConvertFrom-Json
$activePort = $activeConfig.port
if (-not $activeConfig.httpsPort) { $activeConfig | Add-Member -NotePropertyName httpsPort -NotePropertyValue $httpsPort -Force }
if ($networks) {
    & $installedExe --set-networks $networks --data $dataDirectory
    if ($LASTEXITCODE -ne 0) { throw 'Las redes indicadas no son validas. Usa redes privadas como 192.168.1.0/24.' }
}

Register-MonitorService
Start-Service -Name $serviceName
if (-not (Test-WebServer $activePort)) {
    throw "El servicio no responde en el puerto $activePort. Consulta el Visor de eventos, origen PCMonitor."
}
Write-Host "PCMonitor $(& $installedExe --version) funciona en http://localhost:$activePort/" -ForegroundColor Green

if ($token) {
    Write-Host ''
    Write-Host 'Token de acceso (solo se muestra esta vez):'
    Write-Host "    $token" -ForegroundColor Cyan
    Write-Host ''
}
Write-Host 'Direcciones para el iPhone, desde las redes permitidas:'
Show-Addresses $activeConfig
