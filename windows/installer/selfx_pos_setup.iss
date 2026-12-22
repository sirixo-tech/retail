; =============================================================================
; SelfX POS — Windows Inno Setup 6 Installer Script (F-26)
; =============================================================================
; Build (unsigned CI / local):
;   flutter build windows --release --dart-define=API_BASE_URL=https://api.selfx.in
;   iscc /DAppVersion=2.0.0 windows\installer\selfx_pos_setup.iss
;
; Build (Authenticode signed production release):
;   iscc /DAppVersion=2.0.0 /DSignToolCmd=signtool ^
;     "/Ssigntool=signtool.exe sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /f $CERT /p $PASS $f" ^
;     windows\installer\selfx_pos_setup.iss
; =============================================================================

#ifndef AppVersion
  #define AppVersion "2.0.0"
#endif

#ifndef BuildOutputDir
  #define BuildOutputDir "..\..\build\windows\x64\runner\Release"
#endif

#define AppName "SelfX POS"
#define AppPublisher "SelfX Retail"
#define AppURL "https://selfx.in"
#define AppExeName "SelfXPOS.exe"

[Setup]
AppId={{D9F4A2C7-6C1E-4A3B-9B7D-8E5F2A1C4D90}}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}
AppUpdatesURL={#AppURL}
DefaultDirName={autopf}\SelfX POS
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=Output
OutputBaseFilename=SelfX-POS-Setup-{#AppVersion}
SetupIconFile=..\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\{#AppExeName}
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
AppMutex=Global\SelfXPOS_SingleInstance_Mutex,Local\SelfXPOS_SingleInstance_Mutex
CloseApplications=yes
RestartApplications=yes
ChangesEnvironment=no
MinVersion=10.0.17763

#ifdef SignToolCmd
SignTool={#SignToolCmd}
SignedUninstaller=yes
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "autostart"; Description: "Launch {#AppName} automatically when Windows starts"; GroupDescription: "Counter Terminal Options:"; Flags: unchecked

[Files]
Source: "{#BuildOutputDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "*.pdb,*.lib,*.exp,*.ilk"

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppExeName}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SelfXRetailPOS"; ValueData: """{app}\{#AppExeName}"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\{#AppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(AppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\Temp\selfx_updates"
