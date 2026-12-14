# LeadFlow: wipe ALL CRM data and start clean (keeps your config and secrets).
# Deletes: every data row of the LeadFlow tabs in the Google Sheet + the local state folder (deploy\data).
# Then re-creates tabs/reference data (stages, outcomes, settings) and only your admin account.
# There are no uploaded files to delete: WhatsApp media stays on Meta's servers.
# ASCII only (Windows PowerShell 5.1 + PowerShell 7).

. "$PSScriptRoot\common.ps1"

$Tsx = Join-Path $RootDir 'node_modules\tsx\dist\cli.mjs'

try {
  Write-Host ''
  Say 'LeadFlow - RESET ALL DATA'
  Write-Host ''
  if (Test-PortInUse $Port) { Fail "The app is running (port $Port). Close the START-SHARE window first, then run this again." }
  if (-not (Test-Path $VarsFile)) { Fail 'No config yet (deploy\secrets\share.vars). Run START-SHARE once first.' }
  $vars = Read-Vars $VarsFile
  if (-not $vars['GOOGLE_SHEET_ID']) { Fail 'No Google Sheet configured yet. Run START-SHARE once first.' }
  $admin = Get-AdminEmail

  Write-Host '  This permanently deletes:' -ForegroundColor Yellow
  Write-Host "   - all leads, calls, chats, deals, payments, expenses, users... (every row of the LeadFlow tabs) in"
  Write-Host "     https://docs.google.com/spreadsheets/d/$($vars['GOOGLE_SHEET_ID'])"
  Write-Host "   - the local state folder $DataDir (sessions, click codes, queues)"
  Write-Host "  Then it re-creates the default stages/outcomes/settings and only the admin $admin."
  Write-Host '  Tip: File -> Make a copy of the Google Sheet first if you might need the data.' -ForegroundColor Yellow
  Write-Host ''
  $answer = Read-Host '  Type DELETE to continue'
  if ($answer -cne 'DELETE') { Write-Host '  Cancelled. Nothing was changed.' -ForegroundColor Green; return }

  $env:LF_VARS_FILE = $VarsFile
  Say 'Clearing the Google Sheet...'
  Invoke-Native 'clear sheet' { node $Tsx (Join-Path $RootDir 'scripts\reset-sheet.ts') --yes }
  Say 'Deleting local state...'
  if (Test-Path $DataDir) { Remove-Item -Recurse -Force $DataDir }
  New-Item -ItemType Directory -Path $DataDir | Out-Null
  Say 'Re-creating tabs and reference data...'
  Invoke-Native 'init sheet' { node $Tsx (Join-Path $RootDir 'scripts\init-sheet.ts') }
  Invoke-Native 'create admin' { node $Tsx (Join-Path $RootDir 'scripts\create-admin.ts') --email $admin }
  Write-Host ''
  Write-Host '  Done. Data reset. Start the app again with START-SHARE.' -ForegroundColor Green
}
catch {
  if ("$_" -ne 'stopped') { Write-Host "  ERROR: $_" -ForegroundColor Red }
}
