# Initialise the project-local PostgreSQL cluster for PromoAI Studio.
#
# Why a local cluster? The machine-wide PostgreSQL service requires Administrator
# rights to start and stop, which a development shell does not have. This cluster runs
# as the current user on 127.0.0.1, and infrastructure/pgdata is git-ignored, so it is
# created fresh on every machine.
#
# The script is idempotent: run it again and it only starts the cluster and re-asserts
# the role, the database and the loopback authentication rules.
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1
#   powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1 -PgBin "C:\Program Files\PostgreSQL\17\bin" -Port 5433

[CmdletBinding()]
param(
    [string]$PgBin = '',
    [int]$Port = 5433,
    [string]$DbUser = 'promoai',
    [string]$DbPassword = 'promoai',
    [string]$DbName = 'promoai'
)

$ErrorActionPreference = 'Stop'

$PGDATA = Join-Path $PSScriptRoot 'pgdata'

function Resolve-PgBin {
    param([string]$Explicit)

    if ($Explicit) {
        if (Test-Path (Join-Path $Explicit 'pg_ctl.exe')) { return $Explicit }
        throw "pg_ctl.exe was not found in $Explicit"
    }

    # A data directory can only be opened by the major version that created it.
    $wanted = $null
    $versionFile = Join-Path $PGDATA 'PG_VERSION'
    if (Test-Path $versionFile) { $wanted = (Get-Content $versionFile -Raw).Trim() }

    $found = @()
    foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if (-not $base) { continue }
        $root = Join-Path $base 'PostgreSQL'
        if (-not (Test-Path $root)) { continue }
        foreach ($dir in (Get-ChildItem $root -Directory -ErrorAction SilentlyContinue)) {
            $bin = Join-Path $dir.FullName 'bin'
            if ((Test-Path (Join-Path $bin 'pg_ctl.exe')) -and (Test-Path (Join-Path $bin 'psql.exe'))) {
                $found += [pscustomobject]@{ Major = $dir.Name; Bin = $bin }
            }
        }
    }

    if ($wanted) {
        $exact = $found | Where-Object { $_.Major -eq $wanted } | Select-Object -First 1
        if ($exact) { return $exact.Bin }
    }

    $sorted = $found | Sort-Object { try { [int](($_.Major -split '\.')[0]) } catch { 0 } } -Descending
    if ($sorted) { return ($sorted | Select-Object -First 1).Bin }

    $onPath = Get-Command psql -ErrorAction SilentlyContinue
    if ($onPath) { return (Split-Path -Parent $onPath.Source) }

    throw 'PostgreSQL binaries were not found. Install it with: winget install --id PostgreSQL.PostgreSQL.16 --exact'
}

$PgBin = Resolve-PgBin -Explicit $PgBin
$psql = Join-Path $PgBin 'psql.exe'
$pgCtl = Join-Path $PgBin 'pg_ctl.exe'
$initdb = Join-Path $PgBin 'initdb.exe'
$logFile = Join-Path $PGDATA 'server.log'

# 1. Initialise the cluster once.
if (-not (Test-Path (Join-Path $PGDATA 'PG_VERSION'))) {
    Write-Host "Initialising the cluster in $PGDATA ..."
    & $initdb -D $PGDATA -U postgres --auth-local=trust --auth-host=trust --encoding=UTF8 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "initdb failed with exit code $LASTEXITCODE" }
}

# 2. Trust loopback connections. This cluster listens on 127.0.0.1 only; anything
#    reachable from another machine belongs on a real server, not here.
$hba = Join-Path $PGDATA 'pg_hba.conf'
$current = Get-Content $hba
$updated = $current | ForEach-Object { $_ -replace 'scram-sha-256', 'trust' }
if (Compare-Object $current $updated) {
    Set-Content -Path $hba -Value $updated
    Write-Host 'pg_hba.conf set to trust for local development.'
}

# 3. Start the server if it is not running already.
$running = $false
if (Test-Path (Join-Path $PGDATA 'postmaster.pid')) {
    & $pgCtl -D $PGDATA status > $null 2>&1
    $running = ($LASTEXITCODE -eq 0)
}

if (-not $running) {
    Write-Host "Starting PostgreSQL on port $Port ..."
    & $pgCtl -D $PGDATA -o "-p $Port -c listen_addresses=127.0.0.1" -l $logFile -w start | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "pg_ctl could not start the cluster - see $logFile" }
}
else {
    & $pgCtl -D $PGDATA reload | Out-Null
    Write-Host 'PostgreSQL already running; configuration reloaded.'
}

# 4. Wait until the port answers, then create the role and database (idempotent).
$ready = $false
for ($i = 0; $i -lt 20; $i++) {
    & $psql -h 127.0.0.1 -p $Port -U postgres -d postgres -tAc 'SELECT 1' > $null 2>&1
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 500
}
if (-not $ready) {
    throw "PostgreSQL is running but not answering on port $Port. If the cluster was started on another port, stop it first: `"$pgCtl`" -D `"$PGDATA`" stop"
}

$roleExists = & $psql -h 127.0.0.1 -p $Port -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DbUser';"
if ("$roleExists".Trim() -ne '1') {
    & $psql -h 127.0.0.1 -p $Port -U postgres -d postgres -c "CREATE ROLE $DbUser LOGIN PASSWORD '$DbPassword';" | Out-Null
    Write-Host "Created role $DbUser."
}
else {
    Write-Host "Role $DbUser already exists."
}

$dbExists = & $psql -h 127.0.0.1 -p $Port -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DbName';"
if ("$dbExists".Trim() -ne '1') {
    & $psql -h 127.0.0.1 -p $Port -U postgres -d postgres -c "CREATE DATABASE $DbName OWNER $DbUser;" | Out-Null
    Write-Host "Created database $DbName."
}
else {
    Write-Host "Database $DbName already exists."
}

# 5. Verify the application credentials really work - no guessing.
$check = & $psql -h 127.0.0.1 -p $Port -U $DbUser -d $DbName -tAc "SELECT current_database() || '/' || current_user;"
if ($LASTEXITCODE -ne 0) { throw "the application role $DbUser cannot connect to $DbName" }

Write-Host "Verified connection: $check"
Write-Host ''
Write-Host "DATABASE_URL=postgresql://${DbUser}:${DbPassword}@127.0.0.1:${Port}/${DbName}?schema=public"
