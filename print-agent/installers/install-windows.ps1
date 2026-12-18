<#
.SYNOPSIS
    SelfX Retail Print Agent v2.2 — Windows SCM Service & Auto-Start Installer

.DESCRIPTION
    Installs selfx-print-agent.exe as a native Windows Service (--service) under
    Service Control Manager (SCM) when run as Administrator so printing starts
    automatically at boot before user login, with Local LAN Relay & status UI on
    http://127.0.0.1:19100. Falls back cleanly to a per-user Scheduled Task when
    invoked without Administrator privileges (or when -UseScheduledTask is passed).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 `
        -Cloud https://retail.sirixo.com `
        -Token selfx_dev_xxxxx `
        -Scope store `
        -RelayAddr 127.0.0.1:19100
#>
[CmdletBinding()]
param(
    [string]$BinaryPath = "",
    [string]$Cloud = "",
    [string]$Token = "",
    [string]$Scope = "store",
    [string]$RelayAddr = "127.0.0.1:19100",
    [string]$ServiceName = "SelfXPrintAgent",
    [string]$TaskName = "SelfXPrintAgent",
    [switch]$UseScheduledTask
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
$installAsService = $isAdmin -and (-not $UseScheduledTask)

if ($installAsService) {
    $AgentDir = Join-Path $env:ProgramData "SelfXPrintAgent"
    $BinDir = Join-Path $env:ProgramFiles "SelfX Print Agent"
    $InstallBin = Join-Path $BinDir "selfx-print-agent.exe"
    $ConfigPath = Join-Path $AgentDir "config.json"
} else {
    $AgentDir = Join-Path $env:USERPROFILE ".selfx-print-agent"
    $BinDir = $AgentDir
    $InstallBin = Join-Path $AgentDir "selfx-print-agent.exe"
    $ConfigPath = Join-Path $AgentDir "config.json"
}

foreach ($dir in @($AgentDir, $BinDir)) {
    if (-not (Test-Path -Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
}

# Stop any existing service, scheduled task, or standalone process before replacing binary
$existingService = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if ($existingService) {
    if ($existingService.Status -ne "Stopped") {
        Stop-Service -Name $ServiceName -Force -ErrorAction SilentlyContinue
        Start-Sleep -Milliseconds 500
    }
}
$existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existingTask) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
}
Get-Process -Name "selfx-print-agent" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 400

# 1. Locate or build binary
if ($BinaryPath -and (Test-Path -Path $BinaryPath)) {
    Copy-Item -Path $BinaryPath -Destination $InstallBin -Force
} elseif (Test-Path -Path (Join-Path $ScriptDir "..\selfx-print-agent.exe")) {
    Copy-Item -Path (Join-Path $ScriptDir "..\selfx-print-agent.exe") -Destination $InstallBin -Force
} elseif ((Get-Command go -ErrorAction SilentlyContinue) -and (Test-Path -Path (Join-Path $ScriptDir "..\go.mod"))) {
    Write-Host "Building selfx-print-agent.exe from source..."
    Push-Location (Join-Path $ScriptDir "..")
    try {
        & go build -o $InstallBin .
    } finally {
        Pop-Location
    }
} else {
    throw "No selfx-print-agent.exe binary found. Pass -BinaryPath or install Go to build from source."
}

Write-Host "Installed binary -> $InstallBin"

# 2. Optional zero-browser CLI configuration (written to the shared ConfigPath)
$env:SELFX_CONFIG_PATH = $ConfigPath
if ($Cloud -and $Token) {
    Write-Host "Configuring cloud connection ($Cloud, scope=$Scope, config=$ConfigPath)..."
    & $InstallBin configure --cloud $Cloud --token $Token --scope $Scope
    if ($LASTEXITCODE -ne 0) {
        throw "Agent configuration/verification failed (exit code $LASTEXITCODE)."
    }
}

# 3. Register Native Windows Service (Admin) OR fallback Scheduled Task (Standard User)
if ($installAsService) {
    # Persist SELFX_CONFIG_PATH at machine scope so interactive CLI and boot-time SCM service share config.json
    [Environment]::SetEnvironmentVariable("SELFX_CONFIG_PATH", $ConfigPath, "Machine")

    # Remove legacy scheduled task if migrating from task scheduler to native SCM service
    if ($existingTask) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    }
    if ($existingService) {
        & sc.exe delete $ServiceName | Out-Null
        Start-Sleep -Milliseconds 500
    }

    $binArgs = "`"$InstallBin`" --service --config `"$ConfigPath`" --relay-addr $RelayAddr"
    & sc.exe create $ServiceName binPath= $binArgs start= auto DisplayName= "SelfX Retail Print Agent" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to create Windows Service '$ServiceName' (sc.exe exit code $LASTEXITCODE)."
    }

    & sc.exe description $ServiceName "SelfX Retail Autonomous Print Agent v2.2 (Native Windows Service + Local LAN Relay)" | Out-Null
    & sc.exe failure $ServiceName reset= 86400 actions= restart/5000/restart/10000/restart/30000 | Out-Null

    # Add Windows Firewall allow rule when LAN Relay binds all interfaces (0.0.0.0:<port>)
    if ($RelayAddr -match "^0\.0\.0\.0:(\d+)$") {
        $relayPort = $Matches[1]
        & netsh.exe advfirewall firewall delete rule name="SelfX Print Agent LAN Relay" 2>$null | Out-Null
        & netsh.exe advfirewall firewall add rule name="SelfX Print Agent LAN Relay" dir=in action=allow protocol=TCP localport=$relayPort profile=private,domain | Out-Null
        Write-Host "Configured Windows Firewall allow rule for LAN Relay on TCP $relayPort."
    }

    Start-Service -Name $ServiceName
    Write-Host "Native Windows Service '$ServiceName' registered (Auto-Start at boot) and started."
} else {
    if (-not $isAdmin) {
        Write-Warning "Running without Administrator privileges; falling back to per-user AtLogOn Scheduled Task. Re-run as Administrator for boot-time Windows SCM Service (--service)."
    }

    $taskArgs = "--relay-addr $RelayAddr"
    $action = New-ScheduledTaskAction -Execute $InstallBin -Argument $taskArgs -WorkingDirectory $AgentDir
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -RestartCount 999 `
        -RestartInterval (New-TimeSpan -Minutes 1) `
        -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
        -MultipleInstances IgnoreNew

    if ($isAdmin) {
        $trigger = New-ScheduledTaskTrigger -AtStartup
        $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Highest
    } else {
        $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
        $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    }

    Register-ScheduledTask `
        -TaskName $TaskName `
        -Action $action `
        -Trigger $trigger `
        -Settings $settings `
        -Principal $principal `
        -Description "SelfX Retail Autonomous Print Agent v2.2 (Local Bridge + Local LAN Relay)" `
        -Force | Out-Null

    Start-ScheduledTask -TaskName $TaskName
    Write-Host "Scheduled Task '$TaskName' registered and started."
}

# 4. Verify local endpoints (bridge 27182 + LAN relay dashboard 19100)
Start-Sleep -Seconds 1
try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:27182/status" -TimeoutSec 3
    Write-Host ("Bridge health OK: version={0} cloud_connected={1} scope={2}" -f $resp.version, $resp.cloud_connected, $resp.scope)
} catch {
    Write-Warning "Agent not yet responding on http://127.0.0.1:27182/status — check Services/Event Viewer for '$ServiceName'."
}

if ($RelayAddr -and ($RelayAddr.ToLower() -ne "off")) {
    $relayCheckPort = "19100"
    if ($RelayAddr -match ":(\d+)$") {
        $relayCheckPort = $Matches[1]
    }
    try {
        $relayResp = Invoke-RestMethod -Uri "http://127.0.0.1:$relayCheckPort/status" -TimeoutSec 3
        Write-Host ("LAN Relay & Status UI OK: http://127.0.0.1:{0}/ (status={1}, paused={2})" -f $relayCheckPort, $relayResp.status, $relayResp.paused)
    } catch {
        Write-Warning "LAN Relay not yet responding on http://127.0.0.1:$relayCheckPort/status."
    }
}
