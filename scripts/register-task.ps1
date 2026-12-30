<#
.SYNOPSIS
  Registers (or removes) a Windows Task Scheduler job to run the Threads scraper routinely.

.EXAMPLE
  .\scripts\register-task.ps1 -IntervalHours 24 -At "08:00" -Dataset both -Headless
  .\scripts\register-task.ps1 -IntervalHours 24 -At "08:00" -Dataset both -Push -Headless
  .\scripts\register-task.ps1 -Unregister
#>
param(
  [string]$TaskName = "ThreadScrapperRoutine",
  [int]$IntervalHours = 24,
  [string]$At = "08:00",
  [ValidateSet("search", "accounts", "both")]
  [string]$Dataset = "both",
  [switch]$Push,
  [switch]$Headless,
  [switch]$Unregister
)

$ErrorActionPreference = "Stop"

if ($Unregister) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "[OK] Unregistered scheduled task '$TaskName'."
  } else {
    Write-Host "[INFO] Scheduled task '$TaskName' not found."
  }
  exit 0
}

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$NodePath = (Get-Command node -ErrorAction Stop).Source
$CliScript = Join-Path $RepoRoot "apps\scraper\dist\cli.js"
$LogDir = Join-Path $RepoRoot "logs"
$LogFile = Join-Path $LogDir "scheduled-scrape.log"

if (-not (Test-Path $CliScript)) {
  throw "Build missing ($CliScript). Run 'npm run build:scraper' first."
}

New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# Reject cmd.exe metacharacters in resolved paths to avoid shell interpretation issues
foreach ($p in @($RepoRoot, $NodePath, $CliScript, $LogFile)) {
  if ($p -match '[&|<>^%!]') {
    throw "Unsafe shell metacharacter detected in path: $p"
  }
}

$Subcommand = if ($Push) { "scrape:push" } else { "scrape" }
$EscapedRepo = $RepoRoot.Replace("'", "''")
$EscapedNode = $NodePath.Replace("'", "''")
$EscapedCli = $CliScript.Replace("'", "''")
$EscapedLog = $LogFile.Replace("'", "''")
$PsArgs = @("'$EscapedCli'", $Subcommand, "--dataset", $Dataset)
if ($Headless) { $PsArgs += "--headless" }
$PsCommand = "Set-Location -LiteralPath '$EscapedRepo'; & '$EscapedNode' $($PsArgs -join ' ') *>> '$EscapedLog'"
$EncodedCmd = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($PsCommand))
$Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $EncodedCmd" -WorkingDirectory $RepoRoot

$StartTime = [DateTime]::ParseExact($At, "HH:mm", $null)
$Trigger = New-ScheduledTaskTrigger -Once -At $StartTime -RepetitionInterval (New-TimeSpan -Hours $IntervalHours)
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null

Write-Host "[OK] Registered '$TaskName' every $IntervalHours hour(s) starting $At."
Write-Host "     Command:           $Subcommand --dataset $Dataset$(if ($Headless) { ' --headless' })"
Write-Host "     Working directory: $RepoRoot"
Write-Host "     Log file:          $LogFile"
Write-Host "     Run manually:      Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "     Remove task:       .\scripts\register-task.ps1 -Unregister"
