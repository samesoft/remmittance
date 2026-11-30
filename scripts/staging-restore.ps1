$ErrorActionPreference = "Stop"
$bin = "C:\Program Files\PostgreSQL\18\bin"
$repo = Split-Path -Parent $PSScriptRoot
$data = Join-Path $env:TEMP "remit-staging-restore"
$objects = Join-Path $env:TEMP "remit-staging-objects"
$backupDump = Join-Path $env:TEMP "remit-staging-backup.dump"
$backupObjects = Join-Path $env:TEMP "remit-staging-object-backup"
$finalKey = "a9111111111141118111111111111802"
$quarantineKey = "a9111111111141118111111111111803"
$url = "postgresql://postgres@127.0.0.1:55432/remit"

function Stop-Cluster {
  if (Test-Path $data) {
    & "$bin\pg_ctl.exe" -D $data stop -m fast | Out-Host
  }
}

if (Test-Path $data) {
  Stop-Cluster
  Remove-Item $data -Recurse -Force
}
foreach ($path in @($objects, $backupObjects, $backupDump)) {
  if (Test-Path $path) {
    Remove-Item $path -Recurse -Force
  }
}

try {
  & "$bin\initdb.exe" -D $data -U postgres -A trust
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & "$bin\pg_ctl.exe" -D $data -l (Join-Path $data "server.log") -o "-p 55432" -w start
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & "$bin\createdb.exe" -h 127.0.0.1 -p 55432 -U postgres remit
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  $env:DATABASE_URL = $url
  Push-Location $repo
  pnpm db:migrate
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Pop-Location

  $finalDir = Join-Path $objects "customer-documents-final"
  $quarantineDir = Join-Path $objects "customer-documents-quarantine"
  New-Item -ItemType Directory -Force -Path $finalDir, $quarantineDir | Out-Null
  $finalBytes = [byte[]](0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
  [System.IO.File]::WriteAllBytes((Join-Path $finalDir $finalKey), $finalBytes)
  $quarantineBytes = [byte[]](0x73, 0x63, 0x61, 0x6E)
  [System.IO.File]::WriteAllBytes((Join-Path $quarantineDir $quarantineKey), $quarantineBytes)

  $sql = @"
INSERT INTO app.currencies (code, minor_unit_exponent, is_enabled)
VALUES ('USD', 2, true) ON CONFLICT (code) DO NOTHING;
INSERT INTO app.main_agents (id, code, name)
VALUES ('a9111111-1111-4111-8111-111111111111', 'staging-restore', 'Staging');
INSERT INTO app.app_users (id, auth_user_id, display_name)
VALUES ('a9111111-1111-4111-8111-111111111011', 'a9111111-1111-4111-8111-111111111012', 'Restorer');
INSERT INTO app.customers (id, main_agent_id, customer_reference, given_name, family_name)
VALUES ('a9111111-1111-4111-8111-111111111301', 'a9111111-1111-4111-8111-111111111111', 'CUS-RESTORE', 'Rita', 'Restore');
INSERT INTO app.customer_documents (
  id, main_agent_id, customer_id, document_type, issuing_country, object_key,
  storage_bucket, file_name, content_type, byte_size, bytes_received, scan_status,
  review_status, actor_user_id
) VALUES
  ('a9111111-1111-4111-8111-111111111401', 'a9111111-1111-4111-8111-111111111111',
   'a9111111-1111-4111-8111-111111111301', 'PASSPORT', 'US', '$finalKey',
   'final', 'document.png', 'image/png', 8, true, 'CLEAN', 'UNREVIEWED',
   'a9111111-1111-4111-8111-111111111011'),
  ('a9111111-1111-4111-8111-111111111402', 'a9111111-1111-4111-8111-111111111111',
   'a9111111-1111-4111-8111-111111111301', 'PASSPORT', 'US', '$quarantineKey',
   'quarantine', 'document.png', 'image/png', 4, true, 'REJECTED', 'UNREVIEWED',
   'a9111111-1111-4111-8111-111111111011');
"@
  $sqlPath = Join-Path $env:TEMP "remit-staging-seed.sql"
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($sqlPath, $sql.TrimStart(), $utf8)
  & "$bin\psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d remit -v ON_ERROR_STOP=1 -f $sqlPath
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  & "$bin\pg_dump.exe" -h 127.0.0.1 -p 55432 -U postgres -d remit --format=custom --no-owner -f $backupDump
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Copy-Item $objects $backupObjects -Recurse

  & "$bin\dropdb.exe" -h 127.0.0.1 -p 55432 -U postgres remit
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & "$bin\createdb.exe" -h 127.0.0.1 -p 55432 -U postgres remit_staging
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  & "$bin\pg_restore.exe" -h 127.0.0.1 -p 55432 -U postgres -d remit_staging --no-owner $backupDump
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Remove-Item $objects -Recurse -Force
  New-Item -ItemType Directory -Force -Path $objects | Out-Null
  Copy-Item (Join-Path $backupObjects "*") $objects -Recurse

  $rows = & "$bin\psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d remit_staging -t -A -F "|" -c "SELECT storage_bucket, object_key, byte_size FROM app.customer_documents ORDER BY storage_bucket"
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $checked = 0
  foreach ($row in $rows) {
    if (-not $row) { continue }
    $parts = $row.Split("|")
    $bucket = if ($parts[0] -eq "final") { "customer-documents-final" } else { "customer-documents-quarantine" }
    $file = Join-Path (Join-Path $objects $bucket) $parts[1]
    $length = (Get-Item $file).Length
    if ($length -ne [int]$parts[2]) {
      Write-Output "RESTORE_MISMATCH"
      exit 1
    }
    $checked += 1
  }
  if ($checked -ne 2) {
    Write-Output "RESTORE_MISMATCH"
    exit 1
  }
  Write-Output "RESTORE_OK final=$finalKey bytes=8 quarantine=$quarantineKey bytes=4"
}
finally {
  Stop-Cluster
  if (Test-Path $data) { Remove-Item $data -Recurse -Force }
  foreach ($path in @($objects, $backupObjects, $backupDump, (Join-Path $env:TEMP "remit-staging-seed.sql"))) {
    if (Test-Path $path) { Remove-Item $path -Recurse -Force }
  }
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
}
