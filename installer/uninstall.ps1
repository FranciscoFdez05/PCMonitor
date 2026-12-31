<#
.SYNOPSIS
    Removes the PCMonitor service and its program files.
.PARAMETER removeData
    Also deletes the token, the allowed networks, the HTTPS certificate and the action log.
.PARAMETER removePawnIo
    Also uninstalls the PawnIO driver. Other monitoring programs may be using it.
.PARAMETER fromSetup
    Used by the uninstaller, which deletes the program files itself.
#>
[CmdletBinding()]
param(
    [switch]$removeData,
    [switch]$removePawnIo,
    [switch]$fromSetup
)

$ErrorActionPreference = 'Stop'

$serviceName = 'PCMonitor'
$programDirectory = Join-Path $env:ProgramFiles 'PCMonitor'
$dataDirectory = Join-Path $env:ProgramData 'PCMonitor'

if (-not $fromSetup -and (Test-Path (Join-Path $programDirectory 'unins000.exe'))) {
    throw 'PCMonitor se instalo con su instalador. Quitalo desde Configuracion de Windows, Aplicaciones instaladas.'
}

$principal = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = @('-NoProfile', '-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    if ($removeData) { $arguments += '-removeData' }
    if ($removePawnIo) { $arguments += '-removePawnIo' }
    Start-Process -FilePath "$PSHOME\powershell.exe" -Verb RunAs -ArgumentList $arguments
    return
}

$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if ($service) {
    if ($service.Status -ne 'Stopped') {
        Stop-Service -Name $serviceName -Force
        $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    }
    & "$env:SystemRoot\System32\sc.exe" delete $serviceName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'No se pudo eliminar el servicio.' }
}

Remove-Item -Path "HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Application\$serviceName" -Recurse -Force -ErrorAction SilentlyContinue
Get-NetFirewallRule -DisplayName $serviceName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if (-not $fromSetup -and (Test-Path $programDirectory)) { Remove-Item -Path $programDirectory -Recurse -Force }
if ($removeData -and (Test-Path $dataDirectory)) { Remove-Item -Path $dataDirectory -Recurse -Force }

if ($removePawnIo) {
    $pawnIoUninstaller = Join-Path $env:ProgramFiles 'PawnIO\uninstall.exe'
    if (Test-Path $pawnIoUninstaller) {
        $uninstallProcess = Start-Process -FilePath $pawnIoUninstaller -ArgumentList '-uninstall', '-silent' -Wait -PassThru
        if ($uninstallProcess.ExitCode -notin 0, 3010) { Write-Warning "PawnIO devolvio el codigo $($uninstallProcess.ExitCode)." }
    }
}

Write-Host 'PCMonitor se ha desinstalado.' -ForegroundColor Green
if (-not $removeData -and (Test-Path $dataDirectory)) {
    Write-Host "Se conservan el token, las redes, el certificado y el registro en $dataDirectory. Usa -removeData para borrarlos."
}
