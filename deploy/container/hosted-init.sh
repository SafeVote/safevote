#!/bin/sh
# Hosted-profile secrets for the local rehearsal. SYNTHETIC DATA ONLY.
# Run by the hosted job of .github/workflows/container.yml. See README.md here.
#
# Runs once as root inside the rehearsal image. Generates throwaway database
# passwords, a private certificate authority, server certificates and the
# writer token, then gives each service a volume holding only its own files.
# Nothing here is suitable for a real deployment: one process sees every
# secret, the CA key stays online and the certificates last 30 days.
set -eu
umask 077
A=/secrets/admin
if [ -e "$A/.ready" ]; then
  echo "Hosted rehearsal secrets already exist."
  exit 0
fi
if [ -n "$(ls -A "$A")" ]; then
  echo "A previous run stopped part way. Remove the stack's volumes and start again." >&2
  exit 1
fi

for role in sv_owner sv_in sv_archive sv_close sv_gate_owner sv_gate_in sv_gate_archive sv_gate_observer; do
  openssl rand -hex 24 > "$A/password-$role"
done

# url ROLE HOST DATABASE DIRECTORY
url() {
  printf 'postgres://%s:%s@%s:5432/%s?sslmode=verify-full\n' \
    "$1" "$(cat "$A/password-$1")" "$2" "$3" > "$4/url-$1"
}

# The default OpenSSL configuration marks a self-signed request certificate as a CA.
openssl req -x509 -newkey rsa:2048 -nodes -days 30 \
  -subj "/CN=SafeVote local rehearsal CA (synthetic)" \
  -keyout "$A/ca-key.pem" -out "$A/ca.pem" 2>/dev/null

# issue NAME SUBJECT_ALT_NAME DIRECTORY CERTIFICATE KEY
issue() {
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$1" \
    -keyout "$3/$5" -out "/tmp/$1.csr" 2>/dev/null
  printf 'subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n' \
    "$2" > "/tmp/$1.ext"
  openssl x509 -req -in "/tmp/$1.csr" -CA "$A/ca.pem" -CAkey "$A/ca-key.pem" \
    -CAcreateserial -days 30 -extfile "/tmp/$1.ext" -out "$3/$4" 2>/dev/null
}
issue postgres DNS:postgres /secrets/primary server.pem server-key.pem
issue authority DNS:authority /secrets/authority server.pem server-key.pem
issue localhost DNS:localhost /secrets/ingress ingress.pem ingress-key.pem

cp "$A/password-sv_owner" /secrets/primary/owner-password
cp "$A/password-sv_gate_owner" /secrets/authority/owner-password

# The same command as docs/recovery.md. It prints the public binding.
node deploy/recovery.ts keygen "$A/writer-token" > "$A/writer-binding.txt"

url sv_owner postgres safevote "$A"
url sv_close postgres safevote "$A"
url sv_gate_owner authority authority "$A"
url sv_gate_observer authority authority "$A"
url sv_in postgres safevote /secrets/ingress
url sv_gate_in authority authority /secrets/ingress
url sv_archive postgres safevote /secrets/worker
url sv_gate_archive authority authority /secrets/worker
for d in /secrets/ingress /secrets/worker; do
  cp "$A/ca.pem" "$d/ca.pem"
  cp "$A/writer-token" "$d/writer-token"
done
printf '{"bind":"0.0.0.0","origin":"https://localhost:8443","cert":"/secrets/ingress.pem","key":"/secrets/ingress-key.pem"}\n' \
  > /secrets/ingress/tls.json

# The rehearsal image runs services as uid 1000. The PostgreSQL image uses uid 999.
chown -R 1000:1000 "$A" /secrets/ingress /secrets/worker
chown -R 999:999 /secrets/primary /secrets/authority
touch "$A/.ready"
chown 1000:1000 "$A/.ready"
echo "Hosted rehearsal secrets created. Synthetic data only."
