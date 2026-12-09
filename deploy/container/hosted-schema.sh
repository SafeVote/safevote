#!/bin/sh
# Hosted-profile schema for the local rehearsal. SYNTHETIC DATA ONLY.
# Run by the hosted job of .github/workflows/container.yml. See README.md here.
#
# Follows "Prepare a fresh deployment" in docs/recovery.md: install each schema
# as its owner, create the distinct service logins, then apply the grant files.
# Runs in the PostgreSQL image for psql. Passwords are passed as psql variables
# from files and never appear in a command line.
set -eu
S=/secrets
password() { cat "$S/password-$1"; }
primary() {
  PGPASSWORD="$(password sv_owner)" psql -X -q -v ON_ERROR_STOP=1 "$@" \
    "host=postgres port=5432 dbname=safevote user=sv_owner sslmode=verify-full sslrootcert=$S/ca.pem"
}
authority() {
  PGPASSWORD="$(password sv_gate_owner)" psql -X -q -v ON_ERROR_STOP=1 "$@" \
    "host=authority port=5432 dbname=authority user=sv_gate_owner sslmode=verify-full sslrootcert=$S/ca.pem"
}

if [ "$(primary -Atc "SELECT count(*) FROM pg_namespace WHERE nspname='sv_box'")" = 0 ]; then
  primary -f /sql/001_intake.sql
fi
if [ "$(primary -Atc "SELECT count(*) FROM pg_roles WHERE rolname='sv_close'")" = 0 ]; then
  primary -v a="$(password sv_in)" -v b="$(password sv_archive)" -v c="$(password sv_close)" <<'SQL'
BEGIN;
CREATE ROLE sv_in LOGIN PASSWORD :'a';
CREATE ROLE sv_archive LOGIN PASSWORD :'b';
CREATE ROLE sv_close LOGIN PASSWORD :'c';
COMMIT;
SQL
fi
primary -f /sql/grants.sql

if [ "$(authority -Atc "SELECT count(*) FROM pg_namespace WHERE nspname='sv_guard'")" = 0 ]; then
  authority -f /sql/authority.sql
fi
if [ "$(authority -Atc "SELECT count(*) FROM pg_roles WHERE rolname='sv_gate_observer'")" = 0 ]; then
  authority -v a="$(password sv_gate_in)" -v b="$(password sv_gate_archive)" \
    -v c="$(password sv_gate_observer)" <<'SQL'
BEGIN;
CREATE ROLE sv_gate_in LOGIN PASSWORD :'a';
CREATE ROLE sv_gate_archive LOGIN PASSWORD :'b';
CREATE ROLE sv_gate_observer LOGIN PASSWORD :'c';
COMMIT;
SQL
fi
authority -f /sql/authority-grants.sql
echo "Hosted rehearsal schemas, logins and grants installed."
