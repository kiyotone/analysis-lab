#!/usr/bin/env bash
# Backs up the vault (with its git history), Grist, Syncthing, the login (gate.env, gate/) and site config into
# backups/lab-<date>.tar.gz and keeps the newest 7. Copy backups OFF this server.
# The vault is also on your laptop/phone via Syncthing, but that is a sync, not a backup.
#
# Daily at 02:30 via cron (crontab -e):
#   30 2 * * * /home/dev/kirtan/analysis-lab/scripts/backup.sh >> /home/dev/kirtan/analysis-lab/backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."

stamp="$(date +%Y%m%d-%H%M%S)"
work="backups/tmp-${stamp}"
mkdir -p "$work"

echo "[$(date)] Archiving vault..."
tar czf "$work/vault.tar.gz" -C "$(dirname "$(readlink -f vault)")" vault

echo "[$(date)] Archiving app volumes..."
for vol in grist_data syncthing_data; do
  docker run --rm -v "/data/analysis-lab/${vol%_data}:/data:ro" -v "$PWD/$work:/out" alpine \
    tar czf "/out/${vol}.tar.gz" -C /data .
done

cp .env gate.env docker-compose.yml "$work/"
[ -f .agent.env ] && cp .agent.env "$work/"
cp -r gate site connector keys bin scripts .claude CLAUDE.md README.md "$work/"
tar czf "backups/lab-${stamp}.tar.gz" -C backups "tmp-${stamp}"
rm -rf "$work"
chmod 600 "backups/lab-${stamp}.tar.gz"

# keep newest 7
ls -1t backups/lab-*.tar.gz | tail -n +8 | xargs -r rm --
echo "[$(date)] Done: backups/lab-${stamp}.tar.gz"
