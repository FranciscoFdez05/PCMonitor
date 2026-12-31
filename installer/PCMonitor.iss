; Built by build.ps1, which passes AppVersion. The service itself is configured by install.ps1.
#ifndef AppVersion
  #error Use build.ps1
#endif
#define Publisher "FranciscoFdez05"
#define Repository "https://github.com/FranciscoFdez05/PCMonitor"
#define PackageDir "..\artifacts\package"

[Setup]
AppId={{6F0C4B0E-8C43-4C0B-9C55-3B5C1C0E7A21}
AppName=PCMonitor
AppVersion={#AppVersion}
AppVerName=PCMonitor {#AppVersion}
AppPublisher={#Publisher}
AppPublisherURL=https://github.com/{#Publisher}
AppSupportURL={#Repository}/issues
AppUpdatesURL={#Repository}/releases/latest
AppCopyright=© 2026 {#Publisher}
VersionInfoVersion={#AppVersion}
VersionInfoCompany={#Publisher}
VersionInfoCopyright=© 2026 {#Publisher}
VersionInfoDescription=Instalador de PCMonitor
VersionInfoProductName=PCMonitor
VersionInfoProductVersion={#AppVersion}
; A service that runs as SYSTEM must live in a folder that only administrators can change.
PrivilegesRequired=admin
DefaultDirName={commonpf64}\PCMonitor
DisableDirPage=yes
UsePreviousAppDir=no
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0
LicenseFile=..\LICENSE
SetupIconFile=PCMonitor.ico
UninstallDisplayIcon={app}\PCMonitor.exe
UninstallDisplayName=PCMonitor
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
; The service is stopped before copying, so there is nothing else to close.
CloseApplications=no
OutputDir=..\artifacts\release
OutputBaseFilename=PCMonitor-{#AppVersion}-win-x64-setup

[Languages]
Name: "es"; MessagesFile: "compiler:Languages\Spanish.isl"

[Tasks]
Name: "pawnio"; Description: "Instalar el driver PawnIO, necesario para la temperatura de la CPU y los sensores de la placa"; GroupDescription: "Sensores:"
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Dirs]
; install.ps1 may have created it before, and then it would stay behind.
Name: "{app}"; Flags: uninsalwaysuninstall

[Files]
Source: "{#PackageDir}\*"; DestDir: "{app}"; Flags: ignoreversion
; The service keeps the port of this one up to date.
Source: "PCMonitor.url"; DestDir: "{app}"; Flags: onlyifdoesntexist

[Icons]
Name: "{autoprograms}\PCMonitor"; Filename: "{app}\PCMonitor.url"; IconFilename: "{app}\PCMonitor.exe"
Name: "{autodesktop}\PCMonitor"; Filename: "{app}\PCMonitor.url"; IconFilename: "{app}\PCMonitor.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\PCMonitor.url"; Description: "Abrir PCMonitor en el navegador"; Flags: postinstall shellexec nowait skipifsilent runasoriginaluser; Check: IsReady

[Code]
var
  ResultPage: TOutputMsgMemoWizardPage;
  HasFailed: Boolean;

function RunPowerShell(Arguments: String; var Output: AnsiString): Integer;
var
  OutputPath: String;
begin
  OutputPath := ExpandConstant('{tmp}\result.txt');
  if not Exec(ExpandConstant('{cmd}'), ExpandConstant('/S /C ""{sys}\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass ')
    + Arguments + ' > "' + OutputPath + '" 2>&1"', '', SW_HIDE, ewWaitUntilTerminated, Result) then
    Result := -1;
  LoadStringFromFile(OutputPath, Output);
  // It holds the access token.
  DeleteFile(OutputPath);
end;

procedure InitializeWizard;
begin
  ResultPage := CreateOutputMsgMemoPage(wpInstalling, 'PCMonitor está listo',
    'Guarda el token: solo se muestra esta vez.',
    'Con el token y una de estas direcciones se entra desde el iPhone. Al actualizar se conserva el token que ya tenías.', '');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Output: AnsiString;
begin
  if RunPowerShell('-Command "$ErrorActionPreference = ''Stop''; if (Get-Service PCMonitor -ErrorAction SilentlyContinue) { Stop-Service PCMonitor -Force }; exit 0"', Output) <> 0 then
    Result := 'No se ha podido detener el servicio PCMonitor.' + #13#10 + String(Output);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Arguments: String;
  Output: AnsiString;
begin
  if CurStep <> ssPostInstall then
    Exit;
  WizardForm.StatusLabel.Caption := 'Configurando el servicio...';
  Arguments := ExpandConstant('-File "{app}\install.ps1" -fromSetup');
  if not WizardIsTaskSelected('pawnio') then
    Arguments := Arguments + ' -skipPawnIo';
  HasFailed := RunPowerShell(Arguments, Output) <> 0;
  ResultPage.RichEditViewer.Text := String(Output);
  if HasFailed then
  begin
    ResultPage.Caption := 'PCMonitor no se ha podido configurar';
    ResultPage.Description := 'Los archivos están copiados, pero el servicio no funciona.';
    Log('install.ps1 failed: ' + String(Output));
  end;
end;

function IsReady: Boolean;
begin
  Result := not HasFailed;
end;

function GetCustomSetupExitCode: Integer;
begin
  if HasFailed then
    Result := 1
  else
    Result := 0;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Arguments: String;
  ResultCode: Integer;
begin
  if CurUninstallStep <> usUninstall then
    Exit;
  Arguments := ExpandConstant('-NoProfile -ExecutionPolicy Bypass -File "{app}\uninstall.ps1" -fromSetup');
  if not UninstallSilent and (MsgBox('¿Borrar también el token, los ajustes, el certificado y el registro?' + #13#10
    + 'Si vas a volver a instalar PCMonitor, elige No.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES) then
    Arguments := Arguments + ' -removeData';
  if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Arguments, '', SW_HIDE, ewWaitUntilTerminated, ResultCode)
    or (ResultCode <> 0) then
    RaiseException('No se ha podido quitar el servicio PCMonitor.');
end;
