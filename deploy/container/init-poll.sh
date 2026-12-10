#!/bin/sh
# First boot of the official PostgreSQL 17 image, as the postgres OS user.
# The temporary socket-only server has already loaded its trust rules.
set +x
set -eu
umask 077
: "${PGDATA:?PostgreSQL data directory required}"

# A failed first boot can leave PG_VERSION in the volume. Deny access on
# any subsequent start until all setup steps have succeeded. Do not reload
# the temporary server. The image stops it before starting the final one.
hba="$PGDATA/pg_hba.conf"
printf '%s\n' 'local all all reject' > "$hba"

admin() {
  if ! psql -X -q -w -v ON_ERROR_STOP=1 -h /var/run/postgresql -U postgres "$@" >/dev/null 2>&1; then
    echo 'Synthetic poll database initialization failed. Start with a fresh volume.' >&2
    exit 1
  fi
}

admin -d postgres -c "ALTER SYSTEM SET listen_addresses = ''"
admin -d postgres <<'SQL'
SET search_path = pg_catalog, pg_temp;
SET password_encryption = 'scram-sha-256';
SET log_statement = 'none';
SET log_error_verbosity = 'terse';
SET log_min_error_statement = 'panic';

-- Read at most one byte beyond a 64-digit secret and optional final LF.
-- The shell, psql command line and submitted SQL never contain either value.
DO $bootstrap$
DECLARE
  owner_secret text;
  writer_secret text;
BEGIN
  owner_secret := pg_read_file('/run/secrets/owner', 0, 66);
  writer_secret := pg_read_file('/run/secrets/writer', 0, 66);
  IF owner_secret !~ E'^[0-9a-f]{64}\n?$' OR writer_secret !~ E'^[0-9a-f]{64}\n?$' THEN
    RAISE EXCEPTION 'invalid poll secret';
  END IF;
  owner_secret := left(owner_secret, 64);
  writer_secret := left(writer_secret, 64);
  IF owner_secret = writer_secret THEN
    RAISE EXCEPTION 'poll roles require distinct secrets';
  END IF;
  EXECUTE format('CREATE ROLE sv_poll_owner LOGIN NOSUPERUSER PASSWORD %L', owner_secret);
  EXECUTE format('CREATE ROLE sv_poll LOGIN NOSUPERUSER PASSWORD %L', writer_secret);
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'poll role setup failed';
END
$bootstrap$;

CREATE DATABASE sv_poll_db OWNER sv_poll_owner;
SQL
admin -d sv_poll_db -c 'REVOKE CREATE ON SCHEMA public FROM PUBLIC'

# No host entries. The application and pg_isready use the shared socket.
printf '%s\n' 'local all all scram-sha-256' > "$hba.new"
mv "$hba.new" "$hba"
