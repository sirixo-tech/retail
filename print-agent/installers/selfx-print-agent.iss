; SelfX Retail Print Agent v2.2 — Inno Setup Windows Service & LAN Relay Installer
; Build with Inno Setup 6+:
;   1. GOOS=windows GOARCH=amd64 go build -ldflags "-s -w" -o dist\selfx-print-agent.exe .
;   2. iscc installers\selfx-print-agent.iss
;
; Silent / Zero-Touch Enterprise Deployment Example:
;   SelfX-Print-Agent-Setup-2.2.0.exe /VERYSILENT /CLOUD="https://your-store.selfx.in" /TOKEN="selfx_dev_xxx" /SCOPE="store" /RELAY="0.0.0.0:19100"

#define MyAppName "SelfX Print Agent"
#define MyAppVersion "2.2.0"
#define MyAppPublisher "SelfX Retail"
#define MyAppURL "https://selfx.in"
#define MyAppExeName "selfx-print-agent.exe"
#define MyServiceName "SelfXPrintAgent"

[Setup]
AppId={{7D5E4A21-6C91-4B8F-9F42-5E1F83A4B901}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\dist
OutputBaseFilename=SelfX-Print-Agent-Setup-{#MyAppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ChangesEnvironment=yes
UninstallDisplayIcon={app}\{#MyAppExeName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a Desktop shortcut to the Print Agent Status Dashboard (http://127.0.0.1:19100)"; GroupDescription: "Additional shortcuts:"
Name: "lanrelay"; Description: "Enable Local LAN Relay for other counters on this network (0.0.0.0:19100 + Windows Firewall rule)"; GroupDescription: "Network & LAN Relay:"; Flags: unchecked

[Dirs]
Name: "{commonappdata}\SelfXPrintAgent"; Permissions: users-modify

[Files]
Source: "..\dist\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion restartreplace
Source: "README.md"; DestDir: "{app}"; Flags: ignoreversion

[INI]
Filename: "{app}\SelfX Print Agent Status.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://127.0.0.1:19100/"

[Icons]
Name: "{group}\SelfX Print Agent Status Dashboard"; Filename: "{app}\SelfX Print Agent Status.url"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\SelfX Print Agent Status"; Filename: "{app}\SelfX Print Agent Status.url"; Tasks: desktopicon

[Registry]
; Share one config.json between LocalSystem Windows Service and interactive CLI invocations
Root: HKLM; Subkey: "SYSTEM\CurrentControlSet\Control\Session Manager\Environment"; ValueType: expandsz; ValueName: "SELFX_CONFIG_PATH"; ValueData: "{commonappdata}\SelfXPrintAgent\config.json"; Flags: uninsdeletevalue

[Run]
; 1. Stop any prior service instance cleanly before re-registering
Filename: "{sys}\sc.exe"; Parameters: "stop {#MyServiceName}"; Flags: runhidden waituntilterminated; StatusMsg: "Stopping existing SelfX Print Agent service..."
Filename: "{sys}\sc.exe"; Parameters: "delete {#MyServiceName}"; Flags: runhidden waituntilterminated; StatusMsg: "Refreshing Windows Service registration..."

; 2. Optional zero-touch CLI configuration if /CLOUD= and /TOKEN= were supplied
Filename: "{app}\{#MyAppExeName}"; Parameters: "configure --cloud ""{code:GetCloudParam}"" --token ""{code:GetTokenParam}"" --scope ""{code:GetScopeParam}"" --no-verify"; Check: HasCloudConfigParams; Flags: runhidden waituntilterminated; StatusMsg: "Saving SelfX Cloud credentials..."

; 3. Register native Windows SCM Service (--service starts at boot before user login)
Filename: "{sys}\sc.exe"; Parameters: "create {#MyServiceName} binPath= ""\""{app}\{#MyAppExeName}\"" --service --config \""{commonappdata}\SelfXPrintAgent\config.json\"" --relay-addr {code:GetRelayAddr}"" start= auto DisplayName= ""SelfX Retail Print Agent"""; Flags: runhidden waituntilterminated; StatusMsg: "Registering Windows Service ({#MyServiceName})..."
Filename: "{sys}\sc.exe"; Parameters: "description {#MyServiceName} ""SelfX Retail Autonomous Print Agent v{#MyAppVersion} (Cloud Long-Poller + Local LAN Relay)"""; Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "failure {#MyServiceName} reset= 86400 actions= restart/5000/restart/10000/restart/30000"; Flags: runhidden waituntilterminated

; 4. Allow inbound Local LAN Relay traffic on private/domain profiles when LAN Relay is enabled
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""SelfX Print Agent LAN Relay"""; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""SelfX Print Agent LAN Relay"" dir=in action=allow protocol=TCP localport=19100 profile=private,domain"; Check: ShouldOpenFirewall; Flags: runhidden waituntilterminated; StatusMsg: "Adding Windows Firewall rule for LAN Relay (TCP 19100)..."

; 5. Start the Windows Service immediately
Filename: "{sys}\sc.exe"; Parameters: "start {#MyServiceName}"; Flags: runhidden waituntilterminated; StatusMsg: "Starting SelfX Retail Print Agent service..."

; 6. Optionally open local status dashboard on interactive finish
Filename: "http://127.0.0.1:19100/"; Description: "Open SelfX Print Agent Status Dashboard"; Flags: shellexec postinstall skipifsilent nowait

[UninstallRun]
Filename: "{sys}\sc.exe"; Parameters: "stop {#MyServiceName}"; RunOnceId: "StopSelfXService"; Flags: runhidden waituntilterminated
Filename: "{sys}\sc.exe"; Parameters: "delete {#MyServiceName}"; RunOnceId: "DeleteSelfXService"; Flags: runhidden waituntilterminated
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""SelfX Print Agent LAN Relay"""; RunOnceId: "DeleteSelfXFirewall"; Flags: runhidden waituntilterminated

[Code]
function GetCloudParam(Param: String): String;
begin
  Result := ExpandConstant('{param:CLOUD|}');
end;

function GetTokenParam(Param: String): String;
begin
  Result := ExpandConstant('{param:TOKEN|}');
end;

function GetScopeParam(Param: String): String;
begin
  Result := ExpandConstant('{param:SCOPE|store}');
end;

function HasCloudConfigParams(): Boolean;
begin
  Result := (Trim(GetCloudParam('')) <> '') and (Trim(GetTokenParam('')) <> '');
end;

function GetRelayAddr(Param: String): String;
var
  CustomRelay: String;
begin
  CustomRelay := Trim(ExpandConstant('{param:RELAY|}'));
  if CustomRelay <> '' then
    Result := CustomRelay
  else if WizardIsTaskSelected('lanrelay') then
    Result := '0.0.0.0:19100'
  else
    Result := '127.0.0.1:19100';
end;

function ShouldOpenFirewall(): Boolean;
begin
  Result := WizardIsTaskSelected('lanrelay') or (Pos('0.0.0.0:', GetRelayAddr('')) = 1);
end;
