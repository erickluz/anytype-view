#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
mkdir -p backups
out="backups/anytype_view-$(date +%Y%m%d-%H%M%S).dump"
trap 'rm -f "$out.part"' EXIT
docker compose exec -T -u postgres db pg_dump -Fc anytype_view > "$out.part"
docker compose exec -T -u postgres db pg_restore -l < "$out.part" > /dev/null
mv "$out.part" "$out"
find backups -type f -name 'anytype_view-*.dump' -mtime +13 -delete
echo "$out"
