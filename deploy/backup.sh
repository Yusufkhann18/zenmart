#!/bin/sh
# Backs up the running shop (data and images), checks the backup, copies it to ./backups on this server and
# deletes backups older than 14 days. Run it from the project folder or from cron:
#   0 3 * * * cd /opt/zenmart && ./deploy/backup.sh >> /var/log/zenmart-backup.log 2>&1
# Then copy ./backups to a second place (another server, or cloud storage). A backup on the same disk is not enough.
set -eu
cd "$(dirname "$0")/.."

output=$(docker compose exec -T app npm run --silent backup -- --out /data/backups)
printf '%s\n' "$output"
folder=$(printf '%s\n' "$output" | sed -n 's/^Backup saved to //p' | tr -d '\r')
if [ -z "$folder" ]; then
  echo "The backup did not say where it was saved." >&2
  exit 1
fi

docker compose exec -T app npm run --silent backup:verify -- "$folder"

mkdir -p backups
docker compose cp "app:$folder" "backups/$(basename "$folder")"
docker compose exec -T app find /data/backups -maxdepth 1 -name 'zenmart-*' -mtime +14 -exec rm -rf '{}' +
find backups -maxdepth 1 -name 'zenmart-*' -mtime +14 -exec rm -rf '{}' +
echo "Backup ready: backups/$(basename "$folder")"
