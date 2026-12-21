# Initialize the project-local PostgreSQL cluster for PromoAI Studio.
#
# Why a local cluster? The machine-wide PostgreSQL service requires Administrator rights
# to start/stop, which the development shell does not have. This cluster runs as the
# current user on port 5433 and is fully disposable (infrastructure/pgdata is git-ignored).
#
# Usage:  powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1

$ErrorActionPreference = 'Stop'

$PGBIN   = 'C:\Program Files\PostgreSQL\16\bin'
$PGDATA  = Join-Path $PSScriptRoot 'pgdata'
$PGPORT  = 5433
$DBUSER  = 'promoai'
$DBPASS  = 'promoai'
$DBNAME  = 'promoai'

if (-not (Test-Path (Join-Path $PGBIN 'psql.exe'))) {
    throw "PostgreSQL 16 binaries not found at $PGBIN. Install it with: winget install PostgreSQL.PostgreSQL.16"
}

# 1. Initialise the cluster once.
if (-not (Test-Path (Join-Path $PGDATA 'PG_VERSION'))) {
    Write-Host "Initialising cluster in $PGDATA ..."
    & (Join-Path $PGBIN 'initdb.exe') -D $PGDATA -U postgres --auth-local=trust --auth-host=trust --encoding=UTF8 | Out-Null
}

# 2. Make loopback connections trusted. This cluster listens on 127.0.0.1 only and is
#    intended for local development; production deployments use a managed server.
$hba = Join-Path $PGDATA 'pg_hba.conf'
$content = Get-Content $hba
$content = $content | ForEach-Object { $_ -replace 'scram-sha-256', 'trust' }
Set-Content -Path $hba -Value $content
Write-Host 'pg_hba.conf set to trust for local development.'

# 3. Start the server if it is not already listening.
$listening = Get-NetTCPConnection -LocalPort $PGPORT -State Listen -ErrorAction SilentlyContinue
if (-not $listening) {
    Write-Host "Starting PostgreSQL on port $PGPORT ..."
    & (Join-Path $PGBIN 'pg_ctl.exe') -D $PGDATA -o "-p $PGPORT -c listen_addresses=127.0.0.1" -l (Join-Path $PGDATA 'server.log') -w start
}
else {
    # Reload so the pg_hba change takes effect.
    & (Join-Path $PGBIN 'pg_ctl.exe') -D $PGDATA reload | Out-Null
    Write-Host 'PostgreSQL already running; configuration reloaded.'
}

# 4. Create the application role and database (idempotent).
$psql = Join-Path $PGBIN 'psql.exe'
$roleExists = & $psql -h 127.0.0.1 -p $PGPORT -U postgres -d postgres -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DBUSER';"
if ($roleExists -ne '1') {
    & $psql -h 127.0.0.1 -p $PGPORT -U postgres -d postgres -c "CREATE ROLE $DBUSER LOGIN PASSWORD '$DBPASS';"
    Write-Host "Created role $DBUSER."
}
else {
    Write-Host "Role $DBUSER already exists."
}

$dbExists = & $psql -h 127.0.0.1 -p $PGPORT -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$DBNAME';"
if ($dbExists -ne '1') {
    & $psql -h 127.0.0.1 -p $PGPORT -U postgres -d postgres -c "CREATE DATABASE $DBNAME OWNER $DBUSER;"
    Write-Host "Created database $DBNAME."
}
else {
    Write-Host "Database $DBNAME already exists."
}

# 5. Verify the application credentials actually work.
$check = & $psql -h 127.0.0.1 -p $PGPORT -U $DBUSER -d $DBNAME -tAc "SELECT current_database() || '/' || current_user;"
Write-Host "Verified connection: $check"
Write-Host ''
Write-Host "DATABASE_URL=postgresql://${DBUSER}:${DBPASS}@127.0.0.1:${PGPORT}/${DBNAME}?schema=public"
