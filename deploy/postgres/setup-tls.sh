#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
mkdir private tls
openssl rand -hex 32 > private/postgres_password
openssl req -new -x509 -newkey rsa:3072 -nodes -days 3650 -subj "/CN=Anytype View CA" \
  -keyout private/ca.key -out tls/root.crt -addext basicConstraints=critical,CA:TRUE
issue() {
  openssl req -new -newkey rsa:3072 -nodes -subj "/CN=$1" -keyout "$2.key" -out private/request.csr
  openssl x509 -req -in private/request.csr -CA tls/root.crt -CAkey private/ca.key \
    -CAserial private/serial -CAcreateserial -days 825 -out "$2.crt" -extfile <(printf '%s\n' "$3")
}
issue 192.168.0.85 tls/server $'subjectAltName=IP:192.168.0.85\nextendedKeyUsage=serverAuth'
for role in av_windows av_macos av_migrate; do
  dir="private/$role"
  mkdir "$dir"
  issue "$role" "$dir/client" "extendedKeyUsage=clientAuth"
  cp tls/root.crt "$dir/"
  password=$(openssl rand -hex 24)
  openssl pkcs12 -export -name user -in "$dir/client.crt" -inkey "$dir/client.key" \
    -out "$dir/client.p12" -passout fd:3 3<<<"$password"
  printf 'spring.datasource.username=%s\nspring.datasource.hikari.data-source-properties.sslpassword=%s\n' \
    "$role" "$password" > "$dir/database.properties"
  rm "$dir/client.key" "$dir/client.crt"
done
chmod 755 tls
chmod 644 tls/*.crt
docker run --rm -v "$PWD/tls:/tls" postgres:16 chown postgres:postgres /tls/server.key
