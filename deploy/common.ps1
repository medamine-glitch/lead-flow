# Shared helpers for the deploy\*.ps1 scripts. ASCII only (Windows PowerShell 5.1 + PowerShell 7).
# Dot-source it:  . "$PSScriptRoot\common.ps1"

$ErrorActionPreference = 'Stop'

$Port         = 3002                                   # 3000/3001 are kept for other apps
$DeployDir    = $PSScriptRoot
$RootDir      = Split-Path -Parent $DeployDir
$OutDir       = Join-Path $DeployDir 'out'             # tools + generated run folder (gitignored)
$SecretsDir   = Join-Path $DeployDir 'secrets'         # config with secrets (gitignored)
$DataDir      = Join-Path $DeployDir 'data'            # persistent local state (gitignored)
$RunDir       = Join-Path $OutDir 'run'
$VarsFile     = Join-Path $SecretsDir 'share.vars'     # the app config for sharing (never overwritten)
$GoogleKey    = Join-Path $SecretsDir 'google-key.json'
$AdminFile    = Join-Path $SecretsDir 'admin-email.txt'
$Utf8NoBom    = New-Object System.Text.UTF8Encoding $false

Set-Location $RootDir
foreach ($d in @($OutDir, $SecretsDir, $DataDir)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null } }

function Say([string]$msg)  { Write-Host $msg -ForegroundColor Cyan }
function Ok([string]$msg)   { Write-Host "  OK  $msg" -ForegroundColor Green }
function Warn([string]$msg) { Write-Host "  !   $msg" -ForegroundColor Yellow }
function Fail([string]$msg) {
  Write-Host ''
  Write-Host "  FAILED: $msg" -ForegroundColor Red
  Write-Host ''
  throw 'stopped'
}

function New-Secret {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  return [Convert]::ToBase64String($bytes)
}

function Test-PortInUse([int]$p) {
  $c = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue
  return [bool]$c
}

# --- KEY=VALUE config file (dotenv style) --------------------------------------------------------
function Read-Vars([string]$path) {
  $h = [ordered]@{}
  if (-not (Test-Path $path)) { return $h }
  foreach ($line in [System.IO.File]::ReadAllLines($path)) {
    if ($line -match '^\s*([A-Z0-9_]+)\s*=(.*)$') {
      $v = $matches[2].Trim()
      if ($v.Length -ge 2 -and $v.StartsWith('"') -and $v.EndsWith('"')) { $v = $v.Substring(1, $v.Length - 2) }
      $h[$matches[1]] = $v
    }
  }
  return $h
}

function Format-VarLine([string]$k, [string]$v) {
  if ($v -match '[\s#"]' -or $v -match '\\n') { return "$k=`"$($v.Replace('"', '\"'))`"" }
  return "$k=$v"
}

# Set (or add) one key in a vars file, keeping every other line as it is.
function Set-Var([string]$path, [string]$key, [string]$value) {
  $lines = New-Object System.Collections.Generic.List[string]
  if (Test-Path $path) { $lines.AddRange([string[]][System.IO.File]::ReadAllLines($path)) }
  $done = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^\s*$key\s*=") { $lines[$i] = Format-VarLine $key $value; $done = $true }
  }
  if (-not $done) { $lines.Add((Format-VarLine $key $value)) }
  [System.IO.File]::WriteAllLines($path, [string[]]$lines, $Utf8NoBom)
}

function Invoke-Native([string]$label, [scriptblock]$cmd) {
  & $cmd
  if ($LASTEXITCODE -ne 0) { Fail "$label (exit code $LASTEXITCODE)" }
}

function Get-AdminEmail {
  if (Test-Path $AdminFile) {
    $e = ([System.IO.File]::ReadAllText($AdminFile)).Trim()
    if ($e) { return $e }
  }
  $e = (Read-Host 'Admin email for this CRM').Trim()
  if (-not $e) { Fail 'An admin email is required.' }
  [System.IO.File]::WriteAllText($AdminFile, $e, $Utf8NoBom)
  return $e
}
