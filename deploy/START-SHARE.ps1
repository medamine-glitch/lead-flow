# LeadFlow: share the app from this PC through a free Cloudflare quick tunnel.
# Double-click deploy\START-SHARE.cmd. Ctrl+C or closing the window stops the app AND the tunnel.
# ASCII only (Windows PowerShell 5.1 + PowerShell 7).
# -Demo: try the tunnel with in-memory demo data (no Google Sheet, nothing saved, demo logins).
param([switch]$Demo)

. "$PSScriptRoot\common.ps1"

$tunnelProc = $null
$cronProc = $null
$syncProc = $null

# Kill every child process (tunnel, cron loop, wrangler) when this window is closed, even with the X button:
# put this PowerShell process in a Windows job object that kills its members when its last handle closes.
function Enable-KillOnClose {
  if (-not ('LfKillOnClose' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class LfKillOnClose {
  [StructLayout(LayoutKind.Sequential)]
  struct BASIC { public long a; public long b; public uint LimitFlags; public UIntPtr c; public UIntPtr d; public uint e; public UIntPtr f; public uint g; public uint h; }
  [StructLayout(LayoutKind.Sequential)]
  struct IO { public ulong a; public ulong b; public ulong c; public ulong d; public ulong e; public ulong f; }
  [StructLayout(LayoutKind.Sequential)]
  struct EXT { public BASIC Basic; public IO Io; public UIntPtr a; public UIntPtr b; public UIntPtr c; public UIntPtr d; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr j, int c, ref EXT i, uint l);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  static IntPtr job;
  public static bool Enable(IntPtr self) {
    job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) return false;
    EXT info = new EXT();
    info.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (!SetInformationJobObject(job, 9, ref info, (uint)Marshal.SizeOf(typeof(EXT)))) return false;
    return AssignProcessToJobObject(job, self);
  }
}
'@
  }
  try {
    if (-not [LfKillOnClose]::Enable([System.Diagnostics.Process]::GetCurrentProcess().Handle)) { Warn 'Could not link child processes to this window; use Ctrl+C to stop.' }
  } catch { Warn 'Could not link child processes to this window; use Ctrl+C to stop.' }
}

function Show-Address([string]$url) {
  $line = '=' * ($url.Length + 8)
  Write-Host ''
  Write-Host "  $line" -ForegroundColor Green
  Write-Host "      $url" -ForegroundColor Black -BackgroundColor Green
  Write-Host "  $line" -ForegroundColor Green
  Write-Host '  Open this address on any phone or PC. (Copied to the clipboard.)' -ForegroundColor Green
  Write-Host ''
}

function Initialize-Config {
  if (Test-Path $VarsFile) { Ok "config: deploy\secrets\share.vars (kept as is)"; return }
  Say 'Creating the app config (deploy\secrets\share.vars) with new random secrets...'
  $example = Join-Path $RootDir '.dev.vars.example'
  if (-not (Test-Path $example)) { Fail '.dev.vars.example is missing' }
  [System.IO.File]::WriteAllLines($VarsFile, [string[]]@('# LeadFlow config for deploy\START-SHARE (secrets: never commit, never share)'), $Utf8NoBom)
  $vars = Read-Vars $example
  foreach ($k in @($vars.Keys)) {
    $v = $vars[$k]
    switch ($k) {
      'STORE_DRIVER'            { $v = 'sheets' }
      'SESSION_SECRET'          { $v = New-Secret }
      'PUBLIC_API_KEY_SALT'     { $v = New-Secret }
      'CRON_SECRET'             { $v = New-Secret }
      'WHATSAPP_VERIFY_TOKEN'   { $v = New-Secret }
      'WHATSAPP_DISPLAY_NUMBER' { $v = '' }
      'PUBLIC_CORS_ORIGINS'     { $v = '' }
      'VAPID_SUBJECT'           { $v = "mailto:$(Get-AdminEmail)" }
    }
    Set-Var $VarsFile $k $v
  }
  # Web Push keys (bell -> enable notifications)
  try {
    $out = & node $Tsx (Join-Path $RootDir 'scripts\vapid.ts')
    foreach ($l in $out) {
      if ($l -match '^(VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY)=(.+)$') { Set-Var $VarsFile $matches[1] $matches[2] }
    }
  } catch { Warn 'Could not generate Web Push keys (push notifications stay off).' }
  Ok 'config created'
}

function Initialize-Google {
  $vars = Read-Vars $VarsFile
  if (-not $vars['GOOGLE_SHEET_ID']) {
    Write-Host ''
    Write-Host '  LeadFlow stores its data in a Google Sheet (use a NEW, empty spreadsheet for the CRM).' -ForegroundColor Yellow
    $link = (Read-Host '  Paste the link of that Google Sheet').Trim()
    $id = ''
    if ($link -match '/d/([A-Za-z0-9_-]{20,})') { $id = $matches[1] } elseif ($link -match '^[A-Za-z0-9_-]{20,}$') { $id = $link }
    if (-not $id) { Fail 'That does not look like a Google Sheet link (https://docs.google.com/spreadsheets/d/...).' }
    Set-Var $VarsFile 'GOOGLE_SHEET_ID' $id
    $vars = Read-Vars $VarsFile
  }
  if (-not $vars['GOOGLE_SERVICE_ACCOUNT_EMAIL'] -or -not $vars['GOOGLE_PRIVATE_KEY']) {
    $key = $null
    foreach ($p in @($GoogleKey, (Join-Path $RootDir 'google-key.json'))) { if (Test-Path $p) { $key = $p; break } }
    if (-not $key) {
      Write-Host ''
      Write-Host '  One-time Google step (only you can do it):' -ForegroundColor Yellow
      Write-Host '   1. https://console.cloud.google.com -> create a project -> enable "Google Sheets API".'
      Write-Host '   2. IAM & Admin -> Service accounts -> Create -> open it -> Keys -> Add key -> JSON.'
      Write-Host "   3. Save the downloaded file as:  $GoogleKey"
      Write-Host '   4. Share your Google Sheet with the service account email (Editor), then run START-SHARE again.'
      Fail 'Google service-account key not found.'
    }
    $json = Get-Content -Raw -Path $key | ConvertFrom-Json
    if (-not $json.client_email -or -not $json.private_key) { Fail "$key is not a service-account JSON key." }
    Set-Var $VarsFile 'GOOGLE_SERVICE_ACCOUNT_EMAIL' $json.client_email
    Set-Var $VarsFile 'GOOGLE_PRIVATE_KEY' ($json.private_key.Replace("`r", '').Replace("`n", '\n'))
    Ok "Google key loaded from $key"
  }
}

function Get-Cloudflared {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $exe = Join-Path $OutDir 'cloudflared.exe'
  if (Test-Path $exe) { return $exe }
  Say 'Downloading cloudflared (Cloudflare quick tunnel)...'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile "$exe.part"
  Move-Item -Force "$exe.part" $exe
  Unblock-File $exe
  return $exe
}

function Start-Tunnel([string]$exe) {
  $log = Join-Path $env:TEMP 'leadflow-tunnel.log'
  if (Test-Path $log) { Remove-Item -Force $log }
  $script:tunnelProc = Start-Process -FilePath $exe -PassThru -WindowStyle Hidden `
    -ArgumentList @('tunnel', '--no-autoupdate', '--logfile', "`"$log`"", '--url', "http://127.0.0.1:$Port")
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Milliseconds 700
    if ($script:tunnelProc.HasExited) { break }
    if (Test-Path $log) {
      $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -AllMatches | Select-Object -First 1
      if ($m) { return $m.Matches[0].Value }
    }
  }
  # The free quick tunnel has no uptime guarantee: keep the app usable on this PC instead of stopping.
  if (-not $script:tunnelProc.HasExited) { try { Stop-Process -Id $script:tunnelProc.Id -Force -ErrorAction Stop } catch {} }
  Warn "The Cloudflare tunnel did not start (log: $log). Continuing on this PC only; restart START-SHARE later for a public link."
  return $null
}

function Write-RunFolder([string]$url) {
  if (-not (Test-Path $RunDir)) { New-Item -ItemType Directory -Path $RunDir | Out-Null }
  # Wrangler treats the nearest folder with a package.json as the project: it reads wrangler.toml and .dev.vars
  # from there. So the run folder gets its own package.json + a functions entry that imports the real app.
  [System.IO.File]::WriteAllText((Join-Path $RunDir 'package.json'), '{ "private": true, "type": "module" }', $Utf8NoBom)
  $fnDir = Join-Path $RunDir 'functions\api'
  if (-not (Test-Path $fnDir)) { New-Item -ItemType Directory -Path $fnDir | Out-Null }
  $appPath = (Join-Path $RootDir 'src\server\app').Replace('\', '/')
  $entry = @(
    "import { handle } from 'hono/cloudflare-pages';",
    "import app from '$appPath';",
    '',
    'export const onRequest = handle(app);'
  )
  [System.IO.File]::WriteAllLines((Join-Path $fnDir '[[route]].ts'), [string[]]$entry, $Utf8NoBom)
  $distPath = (Join-Path $RootDir 'dist').Replace('\', '/')
  $toml = @(
    'name = "leadflow"',
    "pages_build_output_dir = `"$distPath`"",
    'compatibility_date = "2025-01-01"',
    'compatibility_flags = ["nodejs_compat"]',
    '',
    '[[kv_namespaces]]',
    'binding = "KV"',
    'id = "leadflow-local"',
    '',
    '[vars]',
    'APP_TIMEZONE = "Africa/Casablanca"',
    'DEFAULT_COUNTRY_CODE = "212"',
    'WHATSAPP_GRAPH_VERSION = "v21.0"'
  )
  [System.IO.File]::WriteAllLines((Join-Path $RunDir 'wrangler.toml'), [string[]]$toml, $Utf8NoBom)
  # Per-run settings: share.vars + this run's public address. share.vars itself is never modified here.
  $vars = Read-Vars $VarsFile
  $vars['STORE_DRIVER'] = $(if ($Demo) { 'memory' } else { 'sheets' })
  $vars['PUBLIC_URL'] = $url
  $origins = @($vars['PUBLIC_CORS_ORIGINS'] -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) + $url
  $vars['PUBLIC_CORS_ORIGINS'] = ($origins -join ',')
  $lines = @('# GENERATED by deploy\START-SHARE for this run only. Edit deploy\secrets\share.vars instead.')
  foreach ($k in $vars.Keys) { $lines += (Format-VarLine $k $vars[$k]) }
  [System.IO.File]::WriteAllLines((Join-Path $RunDir '.dev.vars'), [string[]]$lines, $Utf8NoBom)
}

function Stop-Children {
  foreach ($p in @($script:cronProc, $script:syncProc, $script:tunnelProc)) {
    if ($p -and -not $p.HasExited) { try { Stop-Process -Id $p.Id -Force -ErrorAction Stop } catch {} }
  }
}

# ------------------------------------------------------------------------------------------------
$Tsx     = Join-Path $RootDir 'node_modules\tsx\dist\cli.mjs'
$Wrangler = Join-Path $RootDir 'node_modules\wrangler\bin\wrangler.js'
$Tsc     = Join-Path $RootDir 'node_modules\typescript\bin\tsc'
$Vite    = Join-Path $RootDir 'node_modules\vite\bin\vite.js'

try {
  $Host.UI.RawUI.WindowTitle = "LeadFlow share (port $Port)"
  Write-Host ''
  Say "LeadFlow - share from this PC (port $Port)"
  Write-Host ''

  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js is not installed (https://nodejs.org, LTS).' }
  if (Test-PortInUse $Port) { Fail "Port $Port is already in use. Is START-SHARE already running in another window?" }
  if (-not (Test-Path $Wrangler) -or -not (Test-Path $Tsx)) {
    Say 'Installing dependencies (first run)...'
    Invoke-Native 'npm ci' { npm ci --no-audit --no-fund }
  }
  Enable-KillOnClose

  # 1. settings
  Initialize-Config
  if ($Demo) { Warn 'DEMO MODE: in-memory demo data, nothing is saved (admin@demo.local / admin1234).' } else { Initialize-Google }
  $env:LF_VARS_FILE = $VarsFile

  # 2 + 3. tunnel
  $cloudflared = Get-Cloudflared
  Say 'Starting the Cloudflare quick tunnel...'
  $url = Start-Tunnel $cloudflared
  if (-not $url) { $url = "http://127.0.0.1:$Port" }
  try { Set-Clipboard -Value $url } catch {}
  Show-Address $url

  # 4. public URL + proxy settings for this run only
  Write-RunFolder $url
  Ok 'run settings written (PUBLIC_URL, CORS) - secure cookies follow X-Forwarded-Proto from the tunnel'

  # 5. "database" = the Google Sheet: create missing tabs/columns + reference data (stages, outcomes, settings). No demo data.
  $admin = Get-AdminEmail
  if (-not $Demo) {
    Say 'Preparing the Google Sheet (tabs, columns, stages, outcomes)...'
    & node $Tsx (Join-Path $RootDir 'scripts\init-sheet.ts')
    if ($LASTEXITCODE -ne 0) {
      $sa = (Read-Vars $VarsFile)['GOOGLE_SERVICE_ACCOUNT_EMAIL']
      Fail "Could not prepare the Google Sheet. Make sure it is shared (Editor) with: $sa"
    }
    # 6. admin account (temporary password printed only in this window)
    Invoke-Native 'create admin' { node $Tsx (Join-Path $RootDir 'scripts\create-admin.ts') --email $admin }
  } else { $admin = 'admin@demo.local (password admin1234)' }

  # 7. production build
  Say 'Building the app (production)...'
  Invoke-Native 'type-check' { node $Tsc -b }
  Invoke-Native 'build' { node $Vite build --logLevel warn }
  Ok 'build ready'

  # scheduled jobs (reminders, push, stats, retry queue) while the app runs
  $env:LF_CRON_SECRET = (Read-Vars $VarsFile)['CRON_SECRET']
  $cronProc = Start-Process -FilePath 'node' -ArgumentList @('scripts\share-cron.mjs', "$Port") -WorkingDirectory $RootDir -PassThru -WindowStyle Hidden
  Remove-Item Env:\LF_CRON_SECRET

  # Google Sheets sync (orders tab + website form sheet -> CRM) every 5 minutes, if configured in share.vars
  $syncVars = Read-Vars $VarsFile
  if (-not $Demo -and ($syncVars['SYNC_ORDERS_TAB'] -or $syncVars['SYNC_LANDING_SHEET'])) {
    $syncLog = Join-Path $DataDir 'sync.log'
    $syncProc = Start-Process -FilePath 'node' -ArgumentList @($Tsx, 'scripts\sync-sheets.ts', '--every', '5') -WorkingDirectory $RootDir -PassThru -WindowStyle Hidden `
      -RedirectStandardOutput $syncLog -RedirectStandardError (Join-Path $DataDir 'sync-errors.log')
    Ok "sheet sync every 5 min (log: deploy\data\sync.log)"
  }

  Show-Address $url
  Write-Host "  Admin login: $admin" -ForegroundColor Green
  Write-Host '  Keep this window open and the PC awake and online. Ctrl+C or close the window to stop.' -ForegroundColor Yellow
  Write-Host ''

  $env:WRANGLER_SEND_METRICS = 'false'
  # Wrangler reads wrangler.toml, .dev.vars and functions\ from the run folder (see Write-RunFolder),
  # so start it from inside that folder.
  Push-Location $RunDir
  [System.IO.Directory]::SetCurrentDirectory($RunDir)
  & node $Wrangler pages dev --port $Port --ip 127.0.0.1 `
    --persist-to (Join-Path $DataDir 'state') --show-interactive-dev-session=false --log-level info
}
catch {
  if ("$_" -ne 'stopped') { Write-Host "  ERROR: $_" -ForegroundColor Red }
}
finally {
  Stop-Children
  Set-Location $RootDir
  [System.IO.Directory]::SetCurrentDirectory($RootDir)
  Write-Host ''
  Write-Host '  LeadFlow stopped (tunnel closed). Double-click START-SHARE to start again.' -ForegroundColor Yellow
}
